// First: they take over fetch and WebSocket before anything of the app's loads.
import { apiSettled, unhandledRequests, useApi } from './kit/mockApi.js'
import './kit/mockSocket.js'

import '@fortawesome/fontawesome-svg-core/styles.css'
import '../src/style.css'
import { config as faConfig } from '@fortawesome/fontawesome-svg-core'
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome'
import { setup, type Preview } from '@storybook/vue3-vite'
import { createMemoryHistory } from 'vue-router'
import { ACCESSIBILITY, checkStory, watchForProblems } from './kit/checks.js'
import { createAppRouter } from '../src/router'
import { currentPinia, startApp } from '../src/test/app'
import { gatewaySettled, unansweredCalls } from '../src/test/gateway'
import DialogHost from '../src/components/ui/DialogHost.vue'

faConfig.autoAddCss = false

setup(async (app, context) => {
  watchForProblems(app)
  app.component('Fa', FontAwesomeIcon)
  app.use(currentPinia())
  const router = createAppRouter(createMemoryHistory())
  // The addresses are the app's. Its screens load only for the story of the whole app.
  if (!context?.parameters.wholeApp) for (const route of router.getRoutes()) route.components = { default: { render: () => null } }
  await router.push(context?.parameters.route ?? '/dc')
  app.use(router)
})

export default {
  tags: ['autodocs'],
  globalTypes: {
    theme: { description: 'Theme', toolbar: { icon: 'contrast', items: ['light', 'dark'], dynamicTitle: true } },
  },
  initialGlobals: { theme: 'light' },
  parameters: {
    layout: 'padded',
    controls: { expanded: true, matchers: { color: /(background|color)$/i } },
    backgrounds: { disable: true },
    a11y: ACCESSIBILITY,
    // The app has one connection and one set of stores, so on a docs page each
    // story gets a frame of its own.
    docs: { story: { inline: false, height: '520px' } },
    options: { storySort: { order: ['Guide', 'Views', 'Layout', 'UI', '*'] } },
    viewport: { options: { phone: { name: 'Phone', styles: { width: '375px', height: '812px' }, type: 'mobile' }, phone320: { name: 'Small phone', styles: { width: '320px', height: '640px' }, type: 'mobile' } } },
  },
  decorators: [
    (_story, { parameters }) => ({
      components: { DialogHost },
      template: `<div class="${parameters.layout === 'fullscreen' ? 'h-screen' : ''} bg-surface-0"><story /></div><DialogHost />`,
    }),
  ],
  async beforeEach({ parameters, globals }) {
    useApi(parameters.api)
    await startApp({ theme: globals.theme, ...parameters.app })
  },
  async afterEach(context) {
    await apiSettled()
    await gatewaySettled()
    await checkStory(context, [...unhandledRequests(), ...unansweredCalls()], { setDark: (dark) => document.documentElement.classList.toggle('dark', dark) })
  },
} satisfies Preview
