//! Virtual machines: power, consoles, the guest agent, migration, snapshots,
//! clones and creation — each long operation run as a task with a log.

use std::collections::HashSet;
use std::time::{Duration, Instant};

use base64::Engine;
use http::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::cluster::paths::{ResourceRef, segment, with_query};
use crate::cluster::{ApiError, Kube};
use crate::gateway::console::ConsoleKind;
use crate::rpc::{Ctx, Extension, ExtensionManifest, Registry, RpcError, RpcResult, params};
use crate::tasks::{TaskHandle, TaskTarget};

use super::clone_access;
use super::datavolumes::{self, Settled};
use super::image_probe;

/// The label on what is made along with a VM: the VM's name.
const MADE_FOR: &str = "kubevirt.io/vm";

pub struct KubeVirt;

impl Extension for KubeVirt {
    fn manifest(&self) -> ExtensionManifest {
        ExtensionManifest {
            id: "kubevirt".into(),
            name: "KubeVirt".into(),
            version: env!("CARGO_PKG_VERSION").into(),
            description: "Virtual machine lifecycle, consoles, guest agent, migration, snapshots and clones.".into(),
            requires: vec!["kubevirt.io/v1/virtualmachines".into()],
            methods: vec![],
            topics: vec![],
        }
    }

    fn register(&self, r: &mut Registry) {
        for action in
            ["start", "stop", "shutdown", "restart", "reboot", "reset", "pause", "resume", "freeze", "unfreeze"]
        {
            r.method(&format!("vm.{action}"), move |ctx, p| power(ctx, p, action));
        }
        r.method("vm.migrate", migrate);
        r.method("vm.migrate.cancel", migrate_cancel);
        r.topic("migration.progress", super::migration::progress_topic);
        r.method("vm.guest", guest);
        r.method("vm.screenshot", screenshot);
        r.method("vm.expandSpec", expand_spec);
        r.method("vm.objectGraph", object_graph);
        r.method("vm.delete", delete);
        r.method("vm.create", create);
        r.method("vm.snapshot", snapshot);
        r.method("vm.restore", restore);
        r.method("vm.clone", clone);
        r.method("vm.volume.add", volume_add);
        r.method("vm.volume.remove", volume_remove);
        r.method("console.ticket", console_ticket);
        r.method("datavolume.create", datavolume_create);
        r.method("datavolume.probe", datavolume_probe);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VmParams {
    namespace: String,
    name: String,
}

fn vm(ns: &str, name: &str) -> ResourceRef {
    ResourceRef::new("kubevirt.io/v1", "virtualmachines").ns(ns).named(name)
}

fn vmi(ns: &str, name: &str) -> ResourceRef {
    ResourceRef::new("kubevirt.io/v1", "virtualmachineinstances").ns(ns).named(name)
}

fn target(ns: &str, name: &str) -> TaskTarget {
    TaskTarget { kind: "VirtualMachine".into(), namespace: Some(ns.into()), name: name.into() }
}

/// GET that answers `None` for a 404.
async fn find(kube: &Kube, target: ResourceRef) -> Result<Option<Value>, ApiError> {
    match kube.get(&target.path()?).await {
        Ok(object) => Ok(Some(object)),
        Err(e) if e.is_not_found() => Ok(None),
        Err(e) => Err(e),
    }
}

fn str_at<'a>(value: &'a Value, pointer: &str) -> &'a str {
    value.pointer(pointer).and_then(Value::as_str).unwrap_or_default()
}

/// Poll until `done` says so, logging each change in what `describe` reports.
async fn wait_until<F>(
    task: &TaskHandle,
    timeout: Duration,
    mut probe: impl FnMut() -> F,
    mut done: impl FnMut(&Option<Value>) -> Option<Result<Option<String>, RpcError>>,
    describe: impl Fn(&Option<Value>) -> String,
) -> RpcResult<Option<String>>
where
    F: std::future::Future<Output = Result<Option<Value>, ApiError>>,
{
    let started = Instant::now();
    let mut last = String::new();
    loop {
        let current = probe().await?;
        let description = describe(&current);
        if !description.is_empty() && description != last {
            task.log(description.clone());
            last = description;
        }
        if let Some(outcome) = done(&current) {
            return outcome;
        }
        if started.elapsed() > timeout {
            return Err(RpcError::new(504, "Timeout", format!("gave up waiting after {}s", timeout.as_secs())));
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
}

#[allow(clippy::ref_option, reason = "what `wait_until` describes with")]
fn vmi_state(vmi: &Option<Value>) -> String {
    match vmi {
        None => "VMI: not present".into(),
        Some(vmi) => {
            let phase = str_at(vmi, "/status/phase");
            let node = str_at(vmi, "/status/nodeName");
            let paused = vmi
                .pointer("/status/conditions")
                .and_then(Value::as_array)
                .is_some_and(|c| c.iter().any(|c| c["type"] == "Paused" && c["status"] == "True"));
            let mut state = format!("VMI phase: {phase}");
            if !node.is_empty() {
                state.push_str(&format!(" on {node}"));
            }
            if paused {
                state.push_str(" (paused)");
            }
            state
        }
    }
}

const VMI_FAILED: &str = "the VMI failed to start";

/// The message of a VM's `Failure` condition, when it has one.
fn vm_failure(vm: &Value) -> Option<String> {
    condition(vm, "Failure", "True")
}

/// Why the scheduler cannot place a VMI's pod, when it cannot.
fn unschedulable(vmi: &Value) -> Option<String> {
    condition(vmi, "PodScheduled", "False")
}

/// An instance that exists and has not finished; `KubeVirt` will not start
/// another while it is there.
fn live_instance(vmi: &Value) -> bool {
    !matches!(str_at(vmi, "/status/phase"), "Succeeded" | "Failed")
}

/// A VM's run strategy, with the older `running` field read as `KubeVirt` does.
fn run_strategy(vm: &Value) -> &str {
    match vm.pointer("/spec/runStrategy").and_then(Value::as_str) {
        Some(strategy) => strategy,
        None if vm.pointer("/spec/running") == Some(&Value::Bool(true)) => "Always",
        None => "Halted",
    }
}

/// An instance the scheduler never placed: no node, so no guest ever ran.
fn never_placed(vmi: &Value) -> bool {
    str_at(vmi, "/status/nodeName").is_empty() && matches!(str_at(vmi, "/status/phase"), "" | "Pending" | "Scheduling")
}

/// Why a start is refused because an instance already exists, with the
/// remedy — the scheduler's reasons spelled out when that is what holds it.
fn already_started(ns: &str, name: &str, vmi: &Value) -> String {
    let phase = str_at(vmi, "/status/phase");
    let phase = if phase.is_empty() { "Pending" } else { phase };
    match unschedulable(vmi) {
        Some(why) => {
            let mut out = format!(
                "{ns}/{name} is already started — KubeVirt calls it \"already running\" — but its pod cannot be \
                 placed on any node, so the guest is not running. It will start by itself once the cause is fixed; \
                 Stop cancels the attempt."
            );
            for (problem, remedy) in scheduling_hints(&why) {
                out.push_str(&format!("\n• {problem} Remedy: {remedy}"));
            }
            out.push_str(&format!("\nScheduler: {why}"));
            out
        }
        None if phase == "Running" => format!("{ns}/{name} is already running."),
        None => format!(
            "{ns}/{name} already has an instance in phase {phase}, so it cannot be started again. Remedy: wait for it, \
             or Stop it and start again."
        ),
    }
}

/// The scheduler's reasons ("1 Insufficient memory, 2 node(s) had untolerated
/// taint(s)"), each as a plain explanation and a remedy.
fn scheduling_hints(message: &str) -> Vec<(&'static str, &'static str)> {
    let m = message.to_ascii_lowercase();
    let mut out = Vec::new();
    if m.contains("insufficient memory") {
        out.push((
            "A node the VM is allowed on does not have its memory (plus overhead) left to reserve.",
            "stop or migrate another VM off that node, lower this VM's memory, or widen its placement.",
        ));
    }
    if m.contains("insufficient cpu") {
        out.push((
            "No allowed node has enough unreserved CPU.",
            "free CPU there, lower the vCPUs, or widen the placement.",
        ));
    }
    if m.contains("node affinity/selector") {
        out.push((
            "Some nodes are ruled out by the VM's node placement or affinity (a pin to a node that is off or gone counts).",
            "edit Options → Affinity / Node placement to allow a node that is online and has room, or — with every disk on Ceph — make the pin a preference there.",
        ));
    }
    if m.contains("untolerated taint") {
        out.push((
            "Some nodes carry a taint the VM does not tolerate — usually a node that is offline or shut down.",
            "bring the node back online.",
        ));
    }
    if m.contains("were unschedulable") {
        out.push(("Some nodes are cordoned (maintenance or offline).", "uncordon a node once it is healthy."));
    }
    if m.contains("volume node affinity conflict") {
        out.push((
            "A disk is on storage only some nodes can reach, and none of them is available.",
            "bring that node online, or move the disk to shared storage.",
        ));
    }
    out
}

fn condition(object: &Value, kind: &str, status: &str) -> Option<String> {
    object.pointer("/status/conditions")?.as_array()?.iter().find_map(|c| {
        (c["type"] == kind && c["status"] == status).then(|| {
            let message = str_at(c, "/message");
            if message.is_empty() { str_at(c, "/reason").to_string() } else { message.to_string() }
        })
    })
}

// --- power --------------------------------------------------------------------

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct PowerOptions {
    #[serde(default)]
    force: bool,
    #[serde(default)]
    paused: bool,
    #[serde(default)]
    wait: Option<bool>,
}

#[allow(clippy::unused_async, reason = "called as the other operations are")]
async fn power(ctx: Ctx, p: Value, action: &'static str) -> RpcResult {
    let VmParams { namespace, name } = params(p.clone())?;
    let options: PowerOptions = params(p)?;
    segment("namespace", &namespace)?;
    segment("name", &name)?;
    let kube = ctx.kube()?;
    let wait = options.wait.unwrap_or(true);

    let description = match (action, options.force) {
        ("stop" | "shutdown", true) => "Stop (force)".to_string(),
        ("stop", false) => "Stop".to_string(),
        ("shutdown", false) => "Shutdown".to_string(),
        ("restart", true) => "Restart (force)".to_string(),
        (action, _) => {
            let mut chars = action.chars();
            chars.next().map_or_default(|c| c.to_uppercase().collect::<String>() + chars.as_str())
        }
    };
    let kind = format!("vm.{action}");

    ctx.task(&kind, target(&namespace, &name), format!("{description} {namespace}/{name}"), move |task| async move {
        let ns = namespace.as_str();
        let n = name.as_str();
        let vm_sub = |sub: &str| {
            ResourceRef::new("subresources.kubevirt.io/v1", "virtualmachines").ns(ns).named(n).subresource(sub)
        };
        let vmi_sub = |sub: &str| {
            ResourceRef::new("subresources.kubevirt.io/v1", "virtualmachineinstances").ns(ns).named(n).subresource(sub)
        };

        let before = find(&kube, vmi(ns, n)).await?;
        let before_uid = before.as_ref().map(|v| str_at(v, "/metadata/uid").to_string());
        task.log(format!("requesting {action} of {ns}/{n}"));

        match action {
            "start" => {
                // KubeVirt answers "VM is already running" to a start while an
                // instance exists, even one whose pod was never placed. Say
                // what is really going on, and what to do, instead.
                //
                // An instance that never reached a node never ran a guest, and
                // KubeVirt does not replace it when the VM's settings change
                // (it only sets RestartRequired). Starting again means the
                // user wants another attempt, with the settings as they are
                // now: discard it, and let the start go ahead.
                let mut retried = false;
                if let Some(existing) = before.as_ref().filter(|v| live_instance(v)) {
                    if !never_placed(existing) {
                        return Err(RpcError::new(409, "Conflict", already_started(ns, n, existing)));
                    }
                    let phase = str_at(existing, "/status/phase");
                    task.log(format!(
                        "an earlier start never reached a node (phase {}{}); discarding it and starting again with \
                         the current settings",
                        if phase.is_empty() { "Pending" } else { phase },
                        unschedulable(existing).map_or_default(|why| format!(": {why}")),
                    ));
                    let options = json!({ "apiVersion": "v1", "kind": "DeleteOptions", "gracePeriodSeconds": 0 });
                    match kube.delete(&vmi(ns, n).path()?, Some(&options)).await {
                        Ok(_) => {}
                        Err(e) if e.is_not_found() => {}
                        Err(e) => return Err(e.into()),
                    }
                    wait_until(
                        &task,
                        Duration::from_secs(120),
                        || find(&kube, vmi(ns, n)),
                        |v| match v {
                            Some(v) if Some(str_at(v, "/metadata/uid").to_string()) == before_uid => None,
                            _ => Some(Ok(None)),
                        },
                        vmi_state,
                    )
                    .await?;
                    retried = true;
                }
                // With run strategy Always the controller makes the new
                // instance by itself, a moment after the old one goes, and
                // refuses a start request ("Always does not support manual
                // start requests"). Wait for it rather than asking.
                let controller_starts =
                    retried && find(&kube, vm(ns, n)).await?.as_ref().is_some_and(|m| run_strategy(m) == "Always");
                if controller_starts {
                    task.log("run strategy Always: waiting for the controller to create the new instance");
                    wait_until(
                        &task,
                        Duration::from_secs(120),
                        || find(&kube, vmi(ns, n)),
                        |v| match v {
                            Some(v) if Some(str_at(v, "/metadata/uid").to_string()) != before_uid => Some(Ok(None)),
                            _ => None,
                        },
                        vmi_state,
                    )
                    .await?;
                    task.log("the controller created a new instance");
                } else if let Err(e) =
                    kube.put(&vm_sub("start").path()?, Some(&json!({ "paused": options.paused }))).await
                {
                    if e.message.contains("already running") {
                        let existing = find(&kube, vmi(ns, n)).await.ok().flatten();
                        let message = match existing.as_ref() {
                            Some(v) => already_started(ns, n, v),
                            None => format!(
                                "KubeVirt says {ns}/{n} is already running, but it has no instance: its run strategy \
                                 starts it by itself. Remedy: wait for the controller, or set the run strategy to \
                                 Manual or Halted if it should stay down."
                            ),
                        };
                        return Err(RpcError::new(409, "Conflict", message));
                    }
                    // virt-api refuses a start while an earlier one is still
                    // queued; the VM's Failure condition says why it is stuck.
                    let pending = find(&kube, vm(ns, n)).await.ok().flatten().as_ref().and_then(vm_failure);
                    return Err(match pending {
                        Some(why) if e.message.contains("already underway") => RpcError::new(
                            409,
                            "Conflict",
                            format!("an earlier start of {ns}/{n} is still pending, and cannot proceed: {why}"),
                        ),
                        _ => e.into(),
                    });
                }
                if !wait {
                    return Ok(None);
                }
                let requested = Instant::now();
                let outcome = wait_until(
                    &task,
                    Duration::from_secs(600),
                    || async {
                        // After a retry, the discarded instance is not this start's.
                        let instance = find(&kube, vmi(ns, n))
                            .await?
                            .filter(|v| !retried || Some(str_at(v, "/metadata/uid").to_string()) != before_uid);
                        let machine = find(&kube, vm(ns, n)).await?;
                        Ok::<_, ApiError>(Some(json!({ "vmi": instance, "vm": machine })))
                    },
                    |both| {
                        let both = both.as_ref()?;
                        match str_at(both, "/vmi/status/phase") {
                            "Running" => return Some(Ok(Some("VM is running".into()))),
                            "Failed" => return Some(Err(RpcError::internal(VMI_FAILED))),
                            _ => {}
                        }
                        // With no VMI yet, a Failure on the VM (a disk CDI will
                        // not create, say) will not clear by waiting. One left
                        // from before this start gets a reconcile to clear.
                        if both["vmi"].is_null() && requested.elapsed() > Duration::from_secs(20) {
                            return vm_failure(&both["vm"]).map(|why| Err(RpcError::internal(why)));
                        }
                        None
                    },
                    |both| match both {
                        Some(both) => {
                            let instance = (!both["vmi"].is_null()).then(|| both["vmi"].clone());
                            let mut state = vmi_state(&instance);
                            if let Some(why) = instance.as_ref().and_then(unschedulable) {
                                state.push_str(&format!(" — not schedulable: {why}"));
                            }
                            state
                        }
                        None => String::new(),
                    },
                )
                .await;
                match outcome {
                    // virt-handler says why on the instance's events — a
                    // network it could not set up, a disk it could not open.
                    Err(e) if e.message == VMI_FAILED => {
                        let failed = find(&kube, vmi(ns, n)).await.ok().flatten();
                        let uid = failed.as_ref().map_or_default(|v| str_at(v, "/metadata/uid").to_string());
                        let why = warning_events(&kube, ns, &uid).await.pop();
                        Err(RpcError::internal(match why {
                            Some(why) => format!("{VMI_FAILED}: {why}"),
                            None => VMI_FAILED.to_string(),
                        }))
                    }
                    other => other,
                }
            }
            "stop" | "shutdown" => {
                // Shutdown is ACPI with the guest's grace period; stop without
                // force is the same request, and `force` pulls the plug.
                let body = if options.force { json!({ "gracePeriod": 0 }) } else { json!({}) };
                kube.put(&vm_sub("stop").path()?, Some(&body)).await?;
                if !wait || before.is_none() {
                    return Ok(before.is_none().then_some("VM was not running".into()));
                }
                wait_until(
                    &task,
                    Duration::from_mins(15),
                    || find(&kube, vmi(ns, n)),
                    |vmi| match vmi {
                        None => Some(Ok(Some("VM is stopped".into()))),
                        Some(v) if Some(str_at(v, "/metadata/uid").to_string()) != before_uid => {
                            Some(Ok(Some("VM is stopped".into())))
                        }
                        _ => None,
                    },
                    vmi_state,
                )
                .await
            }
            "restart" => {
                let body = if options.force { json!({ "gracePeriodSeconds": 0 }) } else { json!({}) };
                kube.put(&vm_sub("restart").path()?, Some(&body)).await?;
                if !wait {
                    return Ok(None);
                }
                wait_until(
                    &task,
                    Duration::from_mins(15),
                    || find(&kube, vmi(ns, n)),
                    |vmi| match vmi {
                        Some(v)
                            if Some(str_at(v, "/metadata/uid").to_string()) != before_uid
                                && str_at(v, "/status/phase") == "Running" =>
                        {
                            Some(Ok(Some("VM restarted and is running".into())))
                        }
                        _ => None,
                    },
                    vmi_state,
                )
                .await
            }
            "reboot" => {
                kube.put(&vmi_sub("softreboot").path()?, None).await?;
                Ok(Some("soft reboot requested from the guest".into()))
            }
            "reset" => {
                kube.put(&vmi_sub("reset").path()?, None).await?;
                Ok(Some("VM was reset".into()))
            }
            "pause" => {
                kube.put(&vmi_sub("pause").path()?, Some(&json!({}))).await?;
                Ok(Some("VM paused".into()))
            }
            "resume" => {
                kube.put(&vmi_sub("unpause").path()?, Some(&json!({}))).await?;
                Ok(Some("VM resumed".into()))
            }
            "freeze" => {
                kube.put(&vmi_sub("freeze").path()?, Some(&json!({ "unfreezeTimeout": "5m" }))).await?;
                Ok(Some("guest filesystems frozen (auto-thaw in 5m)".into()))
            }
            "unfreeze" => {
                kube.put(&vmi_sub("unfreeze").path()?, None).await?;
                Ok(Some("guest filesystems thawed".into()))
            }
            other => Err(RpcError::bad_request(format!("unknown action {other}"))),
        }
    })
}

// --- migration ----------------------------------------------------------------

async fn migrate(ctx: Ctx, p: Value) -> RpcResult {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct P {
        namespace: String,
        name: String,
        #[serde(default)]
        target_node: Option<String>,
    }
    let p: P = params(p)?;
    segment("namespace", &p.namespace)?;
    segment("name", &p.name)?;
    let kube = ctx.kube()?;

    let mut spec = json!({ "vmiName": p.name });
    if let Some(node) = p.target_node.as_deref().filter(|n| !n.is_empty()) {
        segment("targetNode", node)?;
        spec["addedNodeSelector"] = json!({ "kubernetes.io/hostname": node });
    }
    let body = json!({
        "apiVersion": "kubevirt.io/v1",
        "kind": "VirtualMachineInstanceMigration",
        "metadata": { "generateName": format!("{}-migration-", p.name), "namespace": p.namespace },
        "spec": spec,
    });

    let description = match &p.target_node {
        Some(node) if !node.is_empty() => format!("Migrate {}/{} to {node}", p.namespace, p.name),
        _ => format!("Migrate {}/{}", p.namespace, p.name),
    };

    ctx.task("vm.migrate", target(&p.namespace, &p.name), description, move |task| async move {
        let ns = p.namespace.as_str();
        let current =
            find(&kube, vmi(ns, &p.name)).await?.ok_or_else(|| RpcError::bad_request("the VM is not running"))?;
        let source_node = str_at(&current, "/status/nodeName").to_string();
        task.log(format!("source node: {source_node}"));
        let cpu_hint = host_cpu_hint(&kube, &current, &source_node).await;
        let mut transfer = super::migration::TaskReporter::new();
        transfer.prepare(&kube, &p.namespace, &p.name, &source_node).await;

        let created = kube
            .post(&ResourceRef::new("kubevirt.io/v1", "virtualmachineinstancemigrations").ns(ns).path()?, &body)
            .await?;
        let migration = str_at(&created, "/metadata/name").to_string();
        task.log(format!("created migration {migration}"));

        let path = ResourceRef::new("kubevirt.io/v1", "virtualmachineinstancemigrations").ns(ns).named(&migration);
        let started = Instant::now();
        let mut last_phase = String::new();
        let mut last_scheduling = String::new();
        loop {
            let Some(m) = find(&kube, path.clone()).await? else {
                return Err(RpcError::new(409, "Cancelled", "the migration was cancelled (its object was deleted)"));
            };
            let phase = str_at(&m, "/status/phase").to_string();

            let mut line = format!("migration phase: {}", if phase.is_empty() { "Pending" } else { &phase });
            let target_node = str_at(&m, "/status/migrationState/targetNode");
            if !target_node.is_empty() {
                line.push_str(&format!(" → {target_node}"));
            }
            let mode = str_at(&m, "/status/migrationState/mode");
            if !mode.is_empty() {
                line.push_str(&format!(" ({mode})"));
            }
            if line != last_phase {
                task.log(line.clone());
                last_phase = line;
            }

            // A target that cannot be placed is the commonest failure, and
            // KubeVirt only says "unschedulable" after five minutes. The
            // scheduler's own reason — no node with this CPU model, not
            // enough memory — is on the target pod straight away.
            if matches!(phase.as_str(), "" | "Pending" | "Scheduling")
                && let Some(reason) = target_pod_scheduling(&kube, ns, str_at(&m, "/metadata/uid")).await
                && reason != last_scheduling
            {
                task.log(format!("target pod cannot be scheduled: {reason}"));
                if last_scheduling.is_empty()
                    && let Some(hint) = &cpu_hint
                {
                    task.log(format!("hint: {hint}"));
                }
                last_scheduling = reason;
            }

            // Memory moves while the migration is Running; the source
            // virt-handler samples it every five seconds.
            if matches!(phase.as_str(), "TargetReady" | "Running") {
                transfer.sample(&task, &kube, ns, &p.name, &source_node).await;
            }

            match phase.as_str() {
                "Succeeded" => return Ok(Some("migration finished successfully".into())),
                "Failed" => {
                    let reason = str_at(&m, "/status/migrationState/failureReason").to_string();
                    let events = migration_events(&kube, ns, &migration).await;
                    for event in &events {
                        task.log(format!("event: {event}"));
                    }
                    let detail = if !reason.is_empty() {
                        reason
                    } else if !last_scheduling.is_empty() {
                        format!("the target pod could not be scheduled: {last_scheduling}")
                    } else {
                        events.last().cloned().unwrap_or_else(|| "no reason reported".into())
                    };
                    return Err(RpcError::internal(format!("migration failed: {detail}")));
                }
                _ => {}
            }

            if started.elapsed() > Duration::from_secs(3600) {
                return Err(RpcError::new(504, "Timeout", "gave up waiting after 3600s"));
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    })
}

/// When a VM runs with the host's CPU model and no other schedulable node
/// has that CPU, the reason a migration cannot be placed, in words — the
/// scheduler only says "didn't match node affinity".
async fn host_cpu_hint(kube: &Kube, vmi: &Value, source_node: &str) -> Option<String> {
    let model = str_at(vmi, "/spec/domain/cpu/model");
    if !(model.is_empty() || model == "host-model" || model == "host-passthrough") {
        return None;
    }
    const PREFIX: &str = "host-model-cpu.node.kubevirt.io/";
    let host_models = |node: &Value| -> Vec<String> {
        node.pointer("/metadata/labels")
            .and_then(Value::as_object)
            .map_or_default(|labels| labels.keys().filter_map(|k| k.strip_prefix(PREFIX)).map(String::from).collect())
    };
    // Needs `list nodes`; users without it simply get no hint.
    let nodes = kube.get("/api/v1/nodes").await.ok()?;
    let nodes = nodes.get("items")?.as_array()?;
    let source = nodes.iter().find(|n| str_at(n, "/metadata/name") == source_node)?;
    let source_models = host_models(source);
    let source_model = source_models.first()?;
    let compatible = nodes.iter().any(|n| {
        str_at(n, "/metadata/name") != source_node
            && n.pointer("/metadata/labels/kubevirt.io~1schedulable").and_then(Value::as_str) == Some("true")
            && host_models(n).iter().any(|m| m == source_model)
    });
    (!compatible).then(|| {
        format!(
            "the VM uses the host CPU model ({source_model} on {source_node}) and no other node has that CPU; give it a CPU model every node supports (Hardware → Processors) and restart it — like a common CPU type in Proxmox"
        )
    })
}

/// Why a migration's target pod is not scheduled, if it is not.
async fn target_pod_scheduling(kube: &Kube, namespace: &str, migration_uid: &str) -> Option<String> {
    if migration_uid.is_empty() {
        return None;
    }
    let path = with_query(
        &ResourceRef::new("v1", "pods").ns(namespace).path().ok()?,
        &[("labelSelector", Some(format!("kubevirt.io/migrationJobUID={migration_uid}")))],
    );
    let pods = kube.get(&path).await.ok()?;
    pods.get("items")?.as_array()?.iter().find_map(|pod| {
        let condition = pod
            .pointer("/status/conditions")?
            .as_array()?
            .iter()
            .find(|c| c["type"] == "PodScheduled" && c["status"] == "False")?;
        Some(str_at(condition, "/message").to_string()).filter(|m| !m.is_empty())
    })
}

/// The events about a migration, oldest first, as "Reason: message".
async fn migration_events(kube: &Kube, namespace: &str, migration: &str) -> Vec<String> {
    events_matching(kube, namespace, format!("involvedObject.name={migration}")).await
}

/// The warnings about one object, by uid so an earlier instance of the same
/// name does not speak for this one, oldest first.
async fn warning_events(kube: &Kube, namespace: &str, uid: &str) -> Vec<String> {
    if uid.is_empty() {
        return Vec::new();
    }
    events_matching(kube, namespace, format!("involvedObject.uid={uid},type=Warning")).await
}

/// Events matching a field selector, oldest first, as "Reason: message".
async fn events_matching(kube: &Kube, namespace: &str, selector: String) -> Vec<String> {
    let Ok(base) = ResourceRef::new("v1", "events").ns(namespace).path() else {
        return Vec::new();
    };
    let path = with_query(&base, &[("fieldSelector", Some(selector))]);
    let Ok(list) = kube.get(&path).await else {
        return Vec::new();
    };
    let mut events: Vec<(String, String)> = list
        .get("items")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|e| {
            let at = e
                .get("lastTimestamp")
                .and_then(Value::as_str)
                .or_else(|| e.get("eventTime").and_then(Value::as_str))
                .unwrap_or_default()
                .to_string();
            (at, format!("{}: {}", str_at(e, "/reason"), str_at(e, "/message")))
        })
        .collect();
    events.sort();
    events.into_iter().map(|(_, text)| text).collect()
}

async fn migrate_cancel(ctx: Ctx, p: Value) -> RpcResult {
    #[derive(Deserialize)]
    struct P {
        namespace: String,
        migration: String,
    }
    let p: P = params(p)?;
    let path =
        ResourceRef::new("kubevirt.io/v1", "virtualmachineinstancemigrations").ns(&p.namespace).named(&p.migration);
    ctx.kube()?.delete(&path.path()?, None).await?;
    Ok(json!({ "ok": true }))
}

// --- guest agent, screenshots, specs --------------------------------------------

async fn guest(ctx: Ctx, p: Value) -> RpcResult {
    let VmParams { namespace, name } = params(p)?;
    let kube = ctx.kube()?;
    let sub = |s: &str| {
        ResourceRef::new("subresources.kubevirt.io/v1", "virtualmachineinstances")
            .ns(&namespace)
            .named(&name)
            .subresource(s)
    };

    let (os, users, filesystems) = tokio::join!(
        async { kube.get(&sub("guestosinfo").path()?).await },
        async { kube.get(&sub("userlist").path()?).await },
        async { kube.get(&sub("filesystemlist").path()?).await },
    );
    let pack = |r: Result<Value, ApiError>| match r {
        Ok(v) => json!({ "ok": true, "data": v }),
        Err(e) => json!({ "ok": false, "error": e.message }),
    };
    Ok(json!({ "os": pack(os), "users": pack(users), "filesystems": pack(filesystems) }))
}

async fn screenshot(ctx: Ctx, p: Value) -> RpcResult {
    let VmParams { namespace, name } = params(p)?;
    let path = with_query(
        &ResourceRef::new("subresources.kubevirt.io/v1", "virtualmachineinstances")
            .ns(&namespace)
            .named(&name)
            .subresource("vnc/screenshot")
            .path()?,
        &[("moveCursor", Some("false".into()))],
    );
    let (_, headers, bytes) = ctx.kube()?.raw(Method::GET, &path, None, "application/json").await?;
    let content_type = headers.get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("image/png");
    Ok(json!({
        "dataUrl": format!("data:{content_type};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)),
        "takenAt": chrono::Utc::now().timestamp_millis(),
    }))
}

async fn expand_spec(ctx: Ctx, p: Value) -> RpcResult {
    let VmParams { namespace, name } = params(p)?;
    let path = ResourceRef::new("subresources.kubevirt.io/v1", "virtualmachines")
        .ns(&namespace)
        .named(&name)
        .subresource("expand-spec");
    Ok(ctx.kube()?.get(&path.path()?).await?)
}

async fn object_graph(ctx: Ctx, p: Value) -> RpcResult {
    let VmParams { namespace, name } = params(p)?;
    let path = ResourceRef::new("subresources.kubevirt.io/v1", "virtualmachines")
        .ns(&namespace)
        .named(&name)
        .subresource("objectgraph");
    Ok(ctx.kube()?.get(&path.path()?).await?)
}

// --- delete / create ------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteParams {
    namespace: String,
    name: String,
    /// Also delete the PVCs and `DataVolumes` the VM's disks use.
    #[serde(default)]
    delete_disks: bool,
    /// Also those another VM uses, which loses them. They are kept otherwise.
    #[serde(default)]
    shared_too: bool,
}

async fn delete(ctx: Ctx, p: Value) -> RpcResult {
    let p: DeleteParams = params(p)?;
    segment("namespace", &p.namespace)?;
    segment("name", &p.name)?;
    let kube = ctx.kube()?;

    ctx.task(
        "vm.delete",
        target(&p.namespace, &p.name),
        format!("Destroy {}/{}", p.namespace, p.name),
        move |task| async move { remove(&task, &kube, &p).await },
    )
}

async fn remove(task: &TaskHandle, kube: &Kube, p: &DeleteParams) -> Result<Option<String>, RpcError> {
    let ns = p.namespace.as_str();
    let object = find(kube, vm(ns, &p.name)).await?.ok_or_else(|| RpcError::not_found("no such VM"))?;

    let mut claims: Vec<(&'static str, String)> = Vec::new();
    if p.delete_disks {
        for volume in object.pointer("/spec/template/spec/volumes").and_then(Value::as_array).into_iter().flatten() {
            if let Some(dv) = volume.pointer("/dataVolume/name").and_then(Value::as_str) {
                claims.push(("datavolume", dv.to_string()));
            } else if let Some(pvc) = volume.pointer("/persistentVolumeClaim/claimName").and_then(Value::as_str) {
                claims.push(("pvc", pvc.to_string()));
            }
        }
    }

    let options = json!({ "apiVersion": "v1", "kind": "DeleteOptions", "propagationPolicy": "Foreground" });
    kube.delete(&vm(ns, &p.name).path()?, Some(&options)).await?;
    task.log(format!("deleting VM {ns}/{}", p.name));

    wait_until(
        task,
        Duration::from_secs(600),
        || find(kube, vm(ns, &p.name)),
        |v| v.is_none().then_some(Ok(None)),
        |v| {
            if v.is_some() { "waiting for the VM to be removed".into() } else { "VM removed".into() }
        },
    )
    .await?;

    // Read now, with the VM gone: what is left belongs to the others.
    let others = match used_in(kube, ns).await {
        Ok(others) => others,
        Err(e) if claims.is_empty() || p.shared_too => {
            task.log(format!("its cloud-init Secret was left: {}", e.message));
            delete_claims(task, kube, ns, &claims).await?;
            return Ok(Some(format!("VM {ns}/{} destroyed", p.name)));
        }
        Err(e) => {
            return Err(RpcError::new(
                e.status,
                e.reason,
                format!(
                    "the VM is gone and its disks were kept: which other VMs use them could not be read: {}",
                    e.message
                ),
            ));
        }
    };
    claims.retain(|(kind, claim)| {
        let keep = !p.shared_too && others.claims.contains(claim);
        if keep {
            task.log(format!("kept {kind} {claim}: another VM uses it"));
        }
        !keep
    });
    delete_claims(task, kube, ns, &claims).await?;
    delete_secrets(task, kube, ns, &p.name, &others).await;
    Ok(Some(format!("VM {ns}/{} destroyed", p.name)))
}

/// What the VMs of a namespace use.
#[derive(Default)]
struct Used {
    /// Claims, and `DataVolumes`, whose claims share their names.
    claims: HashSet<String>,
    secrets: HashSet<String>,
}

async fn used_in(kube: &Kube, ns: &str) -> Result<Used, ApiError> {
    let mut used = Used::default();
    let path = ResourceRef::new("kubevirt.io/v1", "virtualmachines").ns(ns).path()?;
    let list = kube.get(&path).await?;
    let items = list
        .get("items")
        .and_then(Value::as_array)
        .ok_or_else(|| ApiError::transport("the list of VMs has no items"))?;
    for volume in
        items.iter().filter_map(|vm| vm.pointer("/spec/template/spec/volumes").and_then(Value::as_array)).flatten()
    {
        for claim in ["/dataVolume/name", "/persistentVolumeClaim/claimName"] {
            used.claims.extend(volume.pointer(claim).and_then(Value::as_str).map(String::from));
        }
        for secret in [
            "/cloudInitNoCloud/secretRef/name",
            "/cloudInitNoCloud/networkDataSecretRef/name",
            "/cloudInitConfigDrive/secretRef/name",
            "/cloudInitConfigDrive/networkDataSecretRef/name",
            "/secret/secretName",
            "/sysprep/secret/name",
        ] {
            used.secrets.extend(volume.pointer(secret).and_then(Value::as_str).map(String::from));
        }
    }
    Ok(used)
}

/// Delete the Secrets made for a VM that is gone. They hold its first
/// password, and block another VM of its name. A clone may still use one.
async fn delete_secrets(task: &TaskHandle, kube: &Kube, ns: &str, name: &str, others: &Used) {
    let list = async {
        let path = ResourceRef::new("v1", "secrets").ns(ns).path()?;
        kube.get(&with_query(&path, &[("labelSelector", Some(format!("{MADE_FOR}={name}")))])).await
    };
    let list = match list.await {
        Ok(list) => list,
        Err(e) => return task.log(format!("its cloud-init Secret, if it has one, was left: {}", e.message)),
    };
    for secret in list.get("items").and_then(Value::as_array).into_iter().flatten() {
        let secret = str_at(secret, "/metadata/name");
        if others.secrets.contains(secret) {
            task.log(format!("kept Secret {secret}: another VM uses it"));
            continue;
        }
        let deleted =
            async { kube.delete(&ResourceRef::new("v1", "secrets").ns(ns).named(secret).path()?, None).await };
        match deleted.await {
            Ok(_) => task.log(format!("deleted Secret {secret}")),
            Err(e) if e.is_not_found() => {}
            Err(e) => task.log(format!("could not delete Secret {secret}: {}", e.message)),
        }
    }
}

async fn delete_claims(task: &TaskHandle, kube: &Kube, ns: &str, claims: &[(&str, String)]) -> Result<(), ApiError> {
    for &(kind, ref claim) in claims {
        let target = match kind {
            "datavolume" => ResourceRef::new("cdi.kubevirt.io/v1beta1", "datavolumes").ns(ns).named(claim),
            _ => ResourceRef::new("v1", "persistentvolumeclaims").ns(ns).named(claim),
        };
        match kube.delete(&target.path()?, None).await {
            Ok(_) => task.log(format!("deleted {kind} {claim}")),
            Err(e) if e.is_not_found() => task.log(format!("{kind} {claim} already gone")),
            Err(e) => task.log(format!("could not delete {kind} {claim}: {}", e.message)),
        }
        // A DataVolume's PVC shares its name and is owned by it; remove a
        // leftover claim too so no disk is orphaned.
        if kind == "datavolume" {
            let pvc = ResourceRef::new("v1", "persistentvolumeclaims").ns(ns).named(claim);
            if let Ok(()) = kube.delete(&pvc.path()?, None).await.map(|_| ()) {
                task.log(format!("deleted pvc {claim}"));
            }
        }
    }
    Ok(())
}

/// Create a VM, with any standalone `DataVolumes` its disks need first, and
/// follow imports until the disks are ready.
async fn create(ctx: Ctx, p: Value) -> RpcResult {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct P {
        vm: Value,
        #[serde(default)]
        data_volumes: Vec<Value>,
        #[serde(default)]
        extra_objects: Vec<Value>,
        #[serde(default)]
        start: bool,
    }
    let mut p: P = params(p)?;
    let namespace = p.vm.pointer("/metadata/namespace").and_then(Value::as_str).unwrap_or_default().to_string();
    let name = p.vm.pointer("/metadata/name").and_then(Value::as_str).unwrap_or_default().to_string();
    segment("namespace", &namespace)?;
    segment("name", &name)?;
    let kube = ctx.kube()?;

    if p.start {
        p.vm["spec"]["runStrategy"] = json!("Always");
        if let Some(spec) = p.vm.get_mut("spec").and_then(Value::as_object_mut) {
            spec.remove("running");
        }
    }

    ctx.task("vm.create", target(&namespace, &name), format!("Create VM {namespace}/{name}"), move |task| async move {
        let ns = namespace.as_str();

        // Server-side dry runs first, so a mistake in the VM does not leave
        // half-created disks behind.
        let vm_collection = ResourceRef::new("kubevirt.io/v1", "virtualmachines").ns(ns).path()?;
        kube.post(&format!("{vm_collection}?dryRun=All"), &p.vm).await?;
        task.log("VM definition validated by the API server");

        let templates = p.vm.pointer("/spec/dataVolumeTemplates").and_then(Value::as_array).into_iter().flatten();
        clone_access::grant(&task, &kube, ns, &clone_access::sources(ns, templates.chain(&p.data_volumes))).await;

        for object in &p.extra_objects {
            let (path, kind) = collection_for(object, ns)?;
            create_or_replace_left(&kube, ns, &name, &path, object).await?;
            task.log(format!("created {kind} {}", str_at(object, "/metadata/name")));
        }

        for dv in &p.data_volumes {
            let path = ResourceRef::new("cdi.kubevirt.io/v1beta1", "datavolumes").ns(ns).path()?;
            kube.post(&path, dv).await?;
            task.log(format!("created DataVolume {}", str_at(dv, "/metadata/name")));
        }

        kube.post(&vm_collection, &p.vm).await?;
        task.log(format!("created VM {ns}/{name}"));

        // Follow the disks: template DataVolumes are named in the VM spec.
        let mut disks: Vec<String> = p.data_volumes.iter().map(|dv| str_at(dv, "/metadata/name").to_string()).collect();
        for template in p.vm.pointer("/spec/dataVolumeTemplates").and_then(Value::as_array).into_iter().flatten() {
            disks.push(str_at(template, "/metadata/name").to_string());
        }
        for disk in disks.into_iter().filter(|d| !d.is_empty()) {
            let result =
                datavolumes::follow(&task, &kube, ns, &disk, &format!("disk {disk}"), &[], Duration::from_hours(4))
                    .await;
            if let Err(e) = result {
                task.log(format!("disk {disk}: {}", e.message));
            }
        }

        Ok(Some(if p.start { "VM created and starting".into() } else { "VM created".into() }))
    })
}

/// Create an object a new VM needs, or take over the one an earlier VM of its
/// name left behind. One that is not marked as such, or that a VM uses, is
/// somebody's: the conflict stands.
async fn create_or_replace_left(
    kube: &Kube,
    ns: &str,
    vm: &str,
    collection: &str,
    object: &Value,
) -> Result<(), ApiError> {
    let conflict = match kube.post(collection, object).await {
        Ok(_) => return Ok(()),
        Err(e) if e.status == 409 => e,
        Err(e) => return Err(e),
    };
    let name = segment("name", str_at(object, "/metadata/name"))?;
    let path = format!("{collection}/{name}");
    let there = kube.get(&path).await?;
    let made_for = there.pointer("/metadata/labels").and_then(|labels| labels.get(MADE_FOR)).and_then(Value::as_str);
    if str_at(object, "/kind") != "Secret" || made_for != Some(vm) || used_in(kube, ns).await?.secrets.contains(name) {
        return Err(conflict);
    }
    let mut object = object.clone();
    object["metadata"]["resourceVersion"] = there["metadata"]["resourceVersion"].clone();
    kube.put(&path, Some(&object)).await?;
    Ok(())
}

fn collection_for(object: &Value, namespace: &str) -> Result<(String, String), RpcError> {
    let kind = str_at(object, "/kind");
    let target = match kind {
        "Secret" => ResourceRef::new("v1", "secrets"),
        "ConfigMap" => ResourceRef::new("v1", "configmaps"),
        "PersistentVolumeClaim" => ResourceRef::new("v1", "persistentvolumeclaims"),
        "Service" => ResourceRef::new("v1", "services"),
        other => {
            return Err(RpcError::bad_request(format!("extra objects of kind {other} are not supported")));
        }
    };
    Ok((target.ns(namespace).path()?, kind.to_string()))
}

// --- snapshots, restores, clones ------------------------------------------------

async fn snapshot(ctx: Ctx, p: Value) -> RpcResult {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct P {
        namespace: String,
        name: String,
        snapshot: String,
        #[serde(default)]
        description: Option<String>,
        #[serde(default)]
        api_version: Option<String>,
    }
    let p: P = params(p)?;
    segment("snapshot", &p.snapshot)?;
    let kube = ctx.kube()?;
    let api_version = p.api_version.clone().unwrap_or_else(|| "snapshot.kubevirt.io/v1beta1".into());

    let body = json!({
        "apiVersion": api_version,
        "kind": "VirtualMachineSnapshot",
        "metadata": {
            "name": p.snapshot,
            "namespace": p.namespace,
            "annotations": { "kubevirt-webgui/description": p.description.clone().unwrap_or_default() }
        },
        "spec": { "source": { "apiGroup": "kubevirt.io", "kind": "VirtualMachine", "name": p.name } }
    });

    ctx.task(
        "vm.snapshot",
        target(&p.namespace, &p.name),
        format!("Snapshot {}/{} as {}", p.namespace, p.name, p.snapshot),
        move |task| async move {
            let collection = ResourceRef::new(&api_version, "virtualmachinesnapshots").ns(&p.namespace);
            kube.post(&collection.path()?, &body).await?;
            task.log(format!("created VirtualMachineSnapshot {}", p.snapshot));
            let path = collection.named(&p.snapshot);
            wait_until(
                &task,
                Duration::from_secs(3600),
                || find(&kube, path.clone()),
                |s| match s {
                    None => Some(Err(RpcError::internal("the snapshot disappeared"))),
                    Some(s) if s.pointer("/status/readyToUse").and_then(Value::as_bool) == Some(true) => Some(Ok(None)),
                    Some(s) if str_at(s, "/status/phase") == "Failed" => Some(Err(RpcError::internal(format!(
                        "snapshot failed: {}",
                        s.pointer("/status/error/message").and_then(Value::as_str).unwrap_or("unknown error")
                    )))),
                    _ => None,
                },
                |s| s.as_ref().map_or_default(|s| format!("snapshot phase: {}", str_at(s, "/status/phase"))),
            )
            .await?;

            // KubeVirt leaves out disks it cannot capture — a containerDisk, or a
            // claim whose storage has no VolumeSnapshotClass — and still calls the
            // snapshot ready. Say so, or a rollback later restores less than the
            // person expects.
            let snapshot = find(&kube, path.clone()).await?.unwrap_or(Value::Null);
            let names = |pointer: &str| -> Vec<String> {
                snapshot
                    .pointer(pointer)
                    .and_then(Value::as_array)
                    .map_or_default(|v| v.iter().filter_map(Value::as_str).map(String::from).collect())
            };
            let included = names("/status/snapshotVolumes/includedVolumes");
            let excluded = names("/status/snapshotVolumes/excludedVolumes");
            let indications = names("/status/indications");
            if !indications.is_empty() {
                task.log(format!("consistency: {}", indications.join(", ")));
            }
            task.log(format!(
                "disks included: {}",
                if included.is_empty() { "none".to_string() } else { included.join(", ") }
            ));
            if !excluded.is_empty() {
                let vm_object = find(&kube, vm(&p.namespace, &p.name)).await?.unwrap_or(Value::Null);
                for volume in &excluded {
                    let reason = vm_object
                        .pointer("/status/volumeSnapshotStatuses")
                        .and_then(Value::as_array)
                        .and_then(|s| s.iter().find(|s| str_at(s, "/name") == volume))
                        .map_or_default(|s| str_at(s, "/reason").to_string());
                    task.log(format!(
                        "disk {volume} not included: {}",
                        if reason.is_empty() { "its volume cannot be snapshotted".into() } else { reason }
                    ));
                }
            }
            Ok(Some(if included.is_empty() && !excluded.is_empty() {
                format!(
                    "snapshot is ready, without disk data: {} excluded (only the VM definition was captured)",
                    excluded.join(", ")
                )
            } else if !excluded.is_empty() {
                format!("snapshot is ready; not included: {}", excluded.join(", "))
            } else {
                "snapshot is ready".into()
            }))
        },
    )
}

async fn restore(ctx: Ctx, p: Value) -> RpcResult {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct P {
        namespace: String,
        name: String,
        snapshot: String,
        #[serde(default)]
        api_version: Option<String>,
    }
    let p: P = params(p)?;
    let kube = ctx.kube()?;
    let api_version = p.api_version.clone().unwrap_or_else(|| "snapshot.kubevirt.io/v1beta1".into());
    let restore_name = format!("{}-restore-{}", p.snapshot, chrono::Utc::now().format("%Y%m%d%H%M%S"));
    let body = json!({
        "apiVersion": api_version,
        "kind": "VirtualMachineRestore",
        "metadata": { "name": restore_name, "namespace": p.namespace },
        "spec": {
            "target": { "apiGroup": "kubevirt.io", "kind": "VirtualMachine", "name": p.name },
            "virtualMachineSnapshotName": p.snapshot
        }
    });

    ctx.task(
        "vm.restore",
        target(&p.namespace, &p.name),
        format!("Restore {}/{} from {}", p.namespace, p.name, p.snapshot),
        move |task| async move {
            if let Some(running) = find(&kube, vmi(&p.namespace, &p.name)).await?
                && str_at(&running, "/status/phase") == "Running"
            {
                return Err(RpcError::new(409, "Conflict", "stop the VM before restoring a snapshot"));
            }
            let collection = ResourceRef::new(&api_version, "virtualmachinerestores").ns(&p.namespace);
            kube.post(&collection.path()?, &body).await?;
            task.log(format!("created VirtualMachineRestore {restore_name}"));
            let path = collection.named(&restore_name);
            wait_until(
                &task,
                Duration::from_secs(3600),
                || find(&kube, path.clone()),
                |r| match r {
                    None => Some(Err(RpcError::internal("the restore disappeared"))),
                    Some(r) if r.pointer("/status/complete").and_then(Value::as_bool) == Some(true) => {
                        Some(Ok(Some("restore complete".into())))
                    }
                    _ => None,
                },
                |r| {
                    r.as_ref().and_then(|r| r.pointer("/status/conditions").and_then(Value::as_array)).map_or_default(
                        |c| {
                            c.iter()
                                .filter(|c| c["status"] == "True")
                                .map(|c| format!("{}: {}", str_at(c, "/type"), str_at(c, "/reason")))
                                .collect::<Vec<_>>()
                                .join(", ")
                        },
                    )
                },
            )
            .await
        },
    )
}

async fn clone(ctx: Ctx, p: Value) -> RpcResult {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct P {
        namespace: String,
        name: String,
        target: String,
        #[serde(default)]
        api_version: Option<String>,
        #[serde(default)]
        label_filters: Option<Vec<String>>,
        #[serde(default)]
        annotation_filters: Option<Vec<String>>,
        #[serde(default)]
        new_mac_addresses: Option<Value>,
    }
    let p: P = params(p)?;
    segment("target", &p.target)?;
    let kube = ctx.kube()?;
    let api_version = p.api_version.clone().unwrap_or_else(|| "clone.kubevirt.io/v1beta1".into());
    let clone_name = format!("{}-clone-{}", p.name, chrono::Utc::now().format("%Y%m%d%H%M%S"));
    let mut spec = json!({
        "source": { "apiGroup": "kubevirt.io", "kind": "VirtualMachine", "name": p.name },
        "target": { "apiGroup": "kubevirt.io", "kind": "VirtualMachine", "name": p.target },
    });
    if let Some(filters) = &p.label_filters {
        spec["labelFilters"] = json!(filters);
    }
    if let Some(filters) = &p.annotation_filters {
        spec["annotationFilters"] = json!(filters);
    }
    if let Some(macs) = &p.new_mac_addresses {
        spec["newMacAddresses"] = macs.clone();
    }
    let body = json!({
        "apiVersion": api_version,
        "kind": "VirtualMachineClone",
        "metadata": { "name": clone_name, "namespace": p.namespace },
        "spec": spec,
    });

    ctx.task(
        "vm.clone",
        target(&p.namespace, &p.name),
        format!("Clone {}/{} to {}", p.namespace, p.name, p.target),
        move |task| async move {
            let collection = ResourceRef::new(&api_version, "virtualmachineclones").ns(&p.namespace);
            kube.post(&collection.path()?, &body).await?;
            task.log(format!("created VirtualMachineClone {clone_name}"));
            let path = collection.named(&clone_name);
            wait_until(
                &task,
                Duration::from_hours(4),
                || find(&kube, path.clone()),
                |c| match c.as_ref().map(|c| str_at(c, "/status/phase")) {
                    None => Some(Err(RpcError::internal("the clone disappeared"))),
                    Some("Succeeded") => Some(Ok(Some(format!("clone {} created", p.target)))),
                    Some("Failed") => Some(Err(RpcError::internal("clone failed"))),
                    _ => None,
                },
                |c| c.as_ref().map_or_default(|c| format!("clone phase: {}", str_at(c, "/status/phase"))),
            )
            .await
        },
    )
}

// --- hotplug ------------------------------------------------------------------

/// Change a VM's volumes and disks. A patch replaces both lists whole, so it
/// names the version it was made from: when somebody changed the VM in
/// between, `change` runs again on what is there now. Whether it was changed.
async fn change_volumes(
    kube: &Kube,
    ns: &str,
    name: &str,
    change: impl Fn(&mut Vec<Value>, &mut Vec<Value>) -> bool,
) -> Result<bool, ApiError> {
    let mut tries = 5;
    loop {
        let Some(object) = find(kube, vm(ns, name)).await? else { return Ok(false) };
        let list = |at: &str| object.pointer(at).and_then(Value::as_array).cloned().unwrap_or_default();
        let mut volumes = list("/spec/template/spec/volumes");
        let mut disks = list("/spec/template/spec/domain/devices/disks");
        if !change(&mut volumes, &mut disks) {
            return Ok(false);
        }
        let patch = json!({
            "metadata": { "resourceVersion": object["metadata"]["resourceVersion"] },
            "spec": { "template": { "spec": { "volumes": volumes, "domain": { "devices": { "disks": disks } } } } },
        });
        tries -= 1;
        match kube.patch(&vm(ns, name).path()?, &patch, crate::cluster::PatchKind::Merge).await {
            Ok(_) => return Ok(true),
            Err(e) if e.status == 409 && tries > 0 => {}
            Err(e) => return Err(e),
        }
    }
}

async fn volume_add(ctx: Ctx, p: Value) -> RpcResult {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct P {
        namespace: String,
        name: String,
        volume: String,
        claim: String,
        #[serde(default)]
        bus: Option<String>,
        #[serde(default)]
        data_volume: bool,
        #[serde(default)]
        serial: Option<String>,
    }
    let p: P = params(p)?;
    segment("volume", &p.volume)?;
    segment("claim", &p.claim)?;
    let kube = ctx.kube()?;
    let source = if p.data_volume {
        json!({ "dataVolume": { "name": p.claim, "hotpluggable": true } })
    } else {
        json!({ "persistentVolumeClaim": { "claimName": p.claim, "hotpluggable": true } })
    };
    let mut disk = json!({ "name": p.volume, "disk": { "bus": p.bus.clone().unwrap_or_else(|| "scsi".into()) } });
    if let Some(serial) = &p.serial {
        disk["serial"] = json!(serial);
    }
    let body = json!({ "name": p.volume, "disk": disk, "volumeSource": source });

    ctx.task(
        "vm.hotplug",
        target(&p.namespace, &p.name),
        format!("Hotplug {} into {}/{}", p.claim, p.namespace, p.name),
        move |task| async move {
            let path = ResourceRef::new("subresources.kubevirt.io/v1", "virtualmachineinstances")
                .ns(&p.namespace)
                .named(&p.name)
                .subresource("addvolume");
            kube.put(&path.path()?, Some(&body)).await?;
            task.log(format!("attached {} as {}", p.claim, p.volume));
            // Make it persistent in the VM spec, as `virtctl addvolume --persist` does.
            let persisted = change_volumes(&kube, &p.namespace, &p.name, |volumes, disks| {
                if volumes.iter().any(|v| v["name"] == p.volume.as_str()) {
                    return false;
                }
                let mut volume = body["volumeSource"].clone();
                volume["name"] = json!(p.volume);
                volumes.push(volume);
                disks.push(body["disk"].clone());
                true
            });
            if persisted.await? {
                task.log("persisted the volume in the VM definition");
            }
            Ok(None)
        },
    )
}

async fn volume_remove(ctx: Ctx, p: Value) -> RpcResult {
    #[derive(Deserialize)]
    struct P {
        namespace: String,
        name: String,
        volume: String,
    }
    let p: P = params(p)?;
    let kube = ctx.kube()?;
    ctx.task(
        "vm.unplug",
        target(&p.namespace, &p.name),
        format!("Unplug {} from {}/{}", p.volume, p.namespace, p.name),
        move |task| async move {
            let path = ResourceRef::new("subresources.kubevirt.io/v1", "virtualmachineinstances")
                .ns(&p.namespace)
                .named(&p.name)
                .subresource("removevolume");
            match kube.put(&path.path()?, Some(&json!({ "name": p.volume }))).await {
                Ok(_) => task.log(format!("detached {}", p.volume)),
                Err(e) => task.log(format!("live detach skipped: {}", e.message)),
            }
            let removed = change_volumes(&kube, &p.namespace, &p.name, |volumes, disks| {
                let before = volumes.len() + disks.len();
                volumes.retain(|v| v["name"] != p.volume.as_str());
                disks.retain(|d| d["name"] != p.volume.as_str());
                volumes.len() + disks.len() != before
            });
            if removed.await? {
                task.log("removed the volume from the VM definition");
            }
            Ok(None)
        },
    )
}

// --- consoles -------------------------------------------------------------------

async fn console_ticket(ctx: Ctx, p: Value) -> RpcResult {
    #[derive(Deserialize)]
    struct P {
        namespace: String,
        name: String,
        kind: ConsoleKind,
    }
    let p: P = params(p)?;
    let session = ctx.session()?;
    // Check access now, so a refusal is a clear error rather than a socket
    // that opens and immediately closes.
    let object = session.kube.get(&vmi(&p.namespace, &p.name).path()?).await.map_err(RpcError::from)?;
    if str_at(&object, "/status/phase") != "Running" {
        return Err(RpcError::new(409, "Conflict", "the VM is not running"));
    }
    let ticket =
        ctx.state.consoles.issue(session.kube.clone(), &p.namespace, &p.name, p.kind, &session.user.username)?;
    Ok(json!({ "ticket": ticket, "path": format!("/ws/console/{ticket}") }))
}

// --- disks ------------------------------------------------------------------

/// The size and format of the image at a URL, so a download can be given a
/// disk that fits it.
async fn datavolume_probe(ctx: Ctx, p: Value) -> RpcResult {
    #[derive(Deserialize)]
    struct P {
        url: String,
    }
    let p: P = params(p)?;
    // Signed-in users only: the server, not the browser, makes the request.
    ctx.kube()?;
    let probe = image_probe::probe(&p.url).await.map_err(RpcError::bad_request)?;
    Ok(serde_json::to_value(probe).unwrap_or_default())
}

async fn datavolume_create(ctx: Ctx, p: Value) -> RpcResult {
    #[derive(Deserialize)]
    struct P {
        body: Value,
    }
    let p: P = params(p)?;
    let namespace = str_at(&p.body, "/metadata/namespace").to_string();
    let name = str_at(&p.body, "/metadata/name").to_string();
    segment("namespace", &namespace)?;
    segment("name", &name)?;
    let kube = ctx.kube()?;
    let target = TaskTarget { kind: "DataVolume".into(), namespace: Some(namespace.clone()), name: name.clone() };

    ctx.task("disk.create", target, format!("Create disk {namespace}/{name}"), move |task| async move {
        clone_access::grant(&task, &kube, &namespace, &clone_access::sources(&namespace, [&p.body])).await;
        let collection = ResourceRef::new("cdi.kubevirt.io/v1beta1", "datavolumes").ns(&namespace);
        let created = kube.post(&collection.path()?, &p.body).await?;
        task.log(format!("created DataVolume {}", str_at(&created, "/metadata/name")));
        match datavolumes::follow(&task, &kube, &namespace, &name, "disk", &[], Duration::from_hours(4)).await? {
            Settled::Ready(phase) if phase == "WaitForFirstConsumer" || phase == "PendingPopulation" => {
                Ok(Some("disk will be filled when a VM uses it".into()))
            }
            _ => Ok(Some("disk is ready".into())),
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// rm-server's VMI on 2026-11-13: started, never placed.
    fn stuck() -> Value {
        json!({
            "status": {
                "phase": "Scheduling",
                "conditions": [{
                    "type": "PodScheduled",
                    "status": "False",
                    "reason": "Unschedulable",
                    "message": "0/8 nodes are available: 1 Insufficient memory, 2 node(s) didn't match Pod's node affinity/selector, 2 node(s) had untolerated taint(s), 3 node(s) were unschedulable."
                }]
            }
        })
    }

    #[test]
    fn run_strategy_reads_the_old_running_field() {
        assert_eq!(run_strategy(&json!({ "spec": { "runStrategy": "Always" } })), "Always");
        assert_eq!(run_strategy(&json!({ "spec": { "runStrategy": "Manual" } })), "Manual");
        assert_eq!(run_strategy(&json!({ "spec": { "running": true } })), "Always");
        assert_eq!(run_strategy(&json!({ "spec": { "running": false } })), "Halted");
    }

    #[test]
    fn only_an_unplaced_instance_is_retried() {
        assert!(never_placed(&stuck()));
        assert!(!never_placed(&json!({ "status": { "phase": "Scheduled", "nodeName": "pve-thin-5" } })));
        assert!(!never_placed(&json!({ "status": { "phase": "Running", "nodeName": "pve-thin-5" } })));
    }

    #[test]
    fn a_scheduling_instance_blocks_start() {
        assert!(live_instance(&stuck()));
        assert!(!live_instance(&json!({ "status": { "phase": "Failed" } })));
        assert!(!live_instance(&json!({ "status": { "phase": "Succeeded" } })));
    }

    #[test]
    fn already_started_explains_each_reason_with_a_remedy() {
        let message = already_started("ns", "rm-server", &stuck());
        assert!(message.contains("cannot be placed"), "{message}");
        assert!(message.contains("Stop cancels"), "{message}");
        assert_eq!(message.matches("Remedy:").count(), 4, "{message}");
        assert!(message.contains("Scheduler: 0/8 nodes"), "{message}");
    }

    #[test]
    fn a_pending_instance_without_a_reason_says_to_wait() {
        let message = already_started("ns", "vm", &json!({ "status": { "phase": "Scheduled" } }));
        assert!(message.contains("phase Scheduled") && message.contains("Remedy"), "{message}");
    }

    // --- against an API server that answers from a list ---

    use std::sync::{Arc, Mutex};

    type Calls = Arc<Mutex<Vec<(String, Value)>>>;

    /// What was sent, reads left out.
    fn writes(calls: &Calls) -> Vec<String> {
        calls.lock().unwrap().iter().map(|(call, _)| call.clone()).filter(|c| !c.starts_with("GET")).collect()
    }

    fn cluster(answer: impl Fn(&str, &Value) -> (u16, Value) + Send + Sync + 'static) -> (Kube, Calls) {
        let calls = Calls::default();
        let seen = calls.clone();
        let kube = Kube::answering(move |method, path, body| {
            let short = path.rsplit_once("/namespaces/lab/").map_or(path, |(_, rest)| rest);
            let call = format!("{method} {short}");
            let answered = answer(&call, &body);
            seen.lock().unwrap().push((call, body));
            answered
        });
        (kube, calls)
    }

    fn refused(status: u16) -> (u16, Value) {
        (status, json!({ "kind": "Status", "reason": "Refused", "message": "refused", "code": status }))
    }

    /// Runs `remove` as a task, and gives how it ended.
    async fn removed(kube: Kube, p: DeleteParams) -> Result<Option<String>, RpcError> {
        let (tell, told) = tokio::sync::oneshot::channel();
        crate::tasks::TaskManager::default().spawn("ada", "vm.delete", target("lab", "web"), "", |task| async move {
            let _ = tell.send(remove(&task, &kube, &p).await);
            Ok(None)
        });
        told.await.unwrap()
    }

    fn asks(delete_disks: bool, shared_too: bool) -> DeleteParams {
        DeleteParams { namespace: "lab".into(), name: "web".into(), delete_disks, shared_too }
    }

    fn of_vm(volumes: Value) -> Value {
        json!({ "metadata": { "resourceVersion": "7" }, "spec": { "template": { "spec": { "volumes": volumes } } } })
    }

    /// `web` has a disk of its own and one that `db` uses as well, like its Secret.
    fn sharing(listed: bool) -> (Kube, Calls) {
        let gone = std::sync::atomic::AtomicBool::new(false);
        cluster(move |call, _| match call {
            "DELETE virtualmachines/web" => {
                gone.store(true, std::sync::atomic::Ordering::Relaxed);
                (200, json!({}))
            }
            "GET virtualmachines/web" if gone.load(std::sync::atomic::Ordering::Relaxed) => refused(404),
            "GET virtualmachines/web" => (
                200,
                of_vm(json!([
                    { "name": "root", "dataVolume": { "name": "web-root" } },
                    { "name": "data", "persistentVolumeClaim": { "claimName": "shared" } },
                ])),
            ),
            "GET virtualmachines" if listed => (
                200,
                json!({ "items": [of_vm(json!([
                    { "name": "data", "persistentVolumeClaim": { "claimName": "shared" } },
                    { "name": "seed", "cloudInitNoCloud": { "secretRef": { "name": "web-shared" } } },
                ]))] }),
            ),
            "GET virtualmachines" => refused(403),
            "GET secrets?labelSelector=kubevirt.io%2Fvm%3Dweb" => (
                200,
                json!({ "items": [{ "metadata": { "name": "web-cloudinit" } }, { "metadata": { "name": "web-shared" } }] }),
            ),
            call if call.starts_with("DELETE") => (200, json!({})),
            _ => refused(500),
        })
    }

    #[tokio::test]
    async fn a_disk_another_vm_uses_is_kept_unless_it_is_asked_for() {
        let (kube, calls) = sharing(true);
        removed(kube, asks(true, false)).await.unwrap();
        assert_eq!(
            writes(&calls),
            [
                "DELETE virtualmachines/web",
                "DELETE datavolumes/web-root",
                "DELETE persistentvolumeclaims/web-root",
                "DELETE secrets/web-cloudinit",
            ]
        );

        let (kube, calls) = sharing(true);
        removed(kube, asks(true, true)).await.unwrap();
        assert!(writes(&calls).contains(&"DELETE persistentvolumeclaims/shared".to_string()));
    }

    #[tokio::test]
    async fn disks_are_kept_when_who_else_uses_them_cannot_be_read() {
        let (kube, calls) = sharing(false);
        let said = removed(kube, asks(true, false)).await.unwrap_err().message;
        assert!(said.contains("its disks were kept"), "{said}");
        assert_eq!(writes(&calls), ["DELETE virtualmachines/web"]);

        let (kube, calls) = sharing(false);
        removed(kube, asks(false, false)).await.unwrap();
        assert_eq!(writes(&calls), ["DELETE virtualmachines/web"]);
    }

    #[tokio::test]
    async fn a_secret_left_by_an_earlier_vm_of_the_name_is_taken_over() {
        let ours = json!({ "kind": "Secret", "metadata": { "name": "web-cloudinit" } });
        for (label, used, taken) in [("web", false, true), ("web", true, false), ("db", false, false)] {
            let (kube, calls) = cluster(move |call, _| match call {
                "POST secrets" => refused(409),
                "GET secrets/web-cloudinit" => {
                    (200, json!({ "metadata": { "resourceVersion": "3", "labels": { "kubevirt.io/vm": label } } }))
                }
                "GET virtualmachines" if used => (
                    200,
                    json!({ "items": [of_vm(json!([{ "cloudInitNoCloud": { "secretRef": { "name": "web-cloudinit" } } }]))] }),
                ),
                "GET virtualmachines" => (200, json!({ "items": [] })),
                "PUT secrets/web-cloudinit" => (200, json!({})),
                _ => refused(500),
            });
            let collection = ResourceRef::new("v1", "secrets").ns("lab").path().unwrap();
            let made = create_or_replace_left(&kube, "lab", "web", &collection, &ours).await;
            assert_eq!(made.map_err(|e| e.status), if taken { Ok(()) } else { Err(409) }, "{label} {used}");
            assert_eq!(writes(&calls).len(), if taken { 2 } else { 1 });
        }
    }

    #[tokio::test]
    async fn a_volume_is_added_to_what_somebody_else_just_changed() {
        let version = std::sync::atomic::AtomicU64::new(1);
        let (kube, calls) = cluster(move |call, body| {
            let now = version.load(std::sync::atomic::Ordering::Relaxed);
            match call {
                "GET virtualmachines/web" => {
                    let mut vm = of_vm(json!((0..now).map(|n| json!({ "name": format!("d{n}") })).collect::<Vec<_>>()));
                    vm["metadata"]["resourceVersion"] = json!(now.to_string());
                    // Somebody else adds one right after the first read.
                    version.store(2, std::sync::atomic::Ordering::Relaxed);
                    (200, vm)
                }
                _ if body["metadata"]["resourceVersion"] == json!(now.to_string()) => (200, json!({})),
                _ => refused(409),
            }
        });
        let changed = change_volumes(&kube, "lab", "web", |volumes, _| {
            volumes.push(json!({ "name": "new" }));
            true
        });
        assert!(changed.await.unwrap());
        let sent = calls.lock().unwrap().last().unwrap().1.clone();
        assert_eq!(
            sent["spec"]["template"]["spec"]["volumes"],
            json!([{ "name": "d0" }, { "name": "d1" }, { "name": "new" }])
        );

        let (kube, calls) =
            cluster(|call, _| if call.starts_with("GET") { (200, of_vm(json!([]))) } else { refused(409) });
        assert_eq!(change_volumes(&kube, "lab", "web", |_, _| true).await.unwrap_err().status, 409);
        assert_eq!(writes(&calls).len(), 5);
    }
}
