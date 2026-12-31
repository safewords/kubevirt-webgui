/** Finding form controls and waiting on things in the GUI, by what a person sees. */

function escape(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * The control labelled `label` inside `scope`: works for the wizard's
 * FormRow (label beside the control) and for `label.label` above a control.
 */
export function field(scope, label, { prefix = false } = {}) {
  // The whole label (a required marker or a parenthesised note aside), so
  // "Name" does not find "Namespace"; `prefix` for labels with more after.
  const pattern = prefix ? `^\\s*${escape(label)}` : `^\\s*${escape(label)}\\s*\\*?\\s*(\\(.*\\))?\\s*$`
  return scope
    .locator('label', { hasText: new RegExp(pattern) })
    .first()
    .locator('xpath=..')
    .locator('input:not([type=checkbox]):not([type=radio]), select, textarea')
    .first()
}

/**
 * Pick `name` in a NamespaceSelect: from the list when it is there (the GUI
 * reads namespaces once a minute, so one made a moment ago may not be), or as
 * a typed "New namespace…", which accepts an existing one too.
 */
export async function chooseNamespace(scope, name) {
  const control = field(scope, 'Namespace')
  if ((await control.evaluate((el) => el.tagName)) === 'SELECT') {
    if (await control.locator(`option[value="${name}"]`).count()) return control.selectOption(name)
    await control.selectOption({ label: 'New namespace…' })
  }
  await field(scope, 'Namespace').fill(name)
}

/** A button inside `scope` by its visible text. */
export function button(scope, text, exact = false) {
  return scope.getByRole('button', { name: text, exact })
}

/** Close every open dialog (task viewers opened by an action, say). */
export async function closeDialogs(page) {
  for (let i = 0; i < 4; i++) {
    const dialogs = page.locator('[role=dialog]')
    if (!(await dialogs.count())) return
    await page.keyboard.press('Escape')
    await page.waitForTimeout(250)
    // A form someone began to fill in asks first.
    const discard = page.getByRole('button', { name: 'Discard', exact: true })
    if (await discard.count()) await discard.click()
  }
}

/** The header's Create dropdown → an item. */
export async function createMenu(page, item) {
  const header = page.locator('header')
  await header.getByRole('button', { name: 'Create', exact: true }).click()
  await header.getByRole('button', { name: item, exact: true }).click()
}

/** Open a menu by its button and pick an item in it: a task in the list below can have the same name. */
export async function pick(toggle, item) {
  await toggle.click()
  await toggle.locator('xpath=following-sibling::div').getByRole('button', { name: item }).first().click()
}

/** The object header's dropdown (`More`, `Console`) → an item. */
export const headerMenu = (page, menu, item) => pick(page.getByRole('button', { name: menu, exact: true }).first(), item)

/** A header action button (primary group) by its title. */
export function headerAction(page, title) {
  return page.locator('main > div').first().getByRole('button', { name: title, exact: true })
}

/** Wait for a toast with `title` (and return its text). */
export async function toastText(page, title, timeout = 30_000) {
  const toast = page.locator('div.card', { hasText: title }).last()
  await toast.waitFor({ timeout })
  return toast.innerText()
}
