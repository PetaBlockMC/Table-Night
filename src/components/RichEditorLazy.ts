import { defineAsyncComponent, h } from 'vue'

/** Only a DM who opens it downloads the editor. */
export default defineAsyncComponent({
  loader: () => import('./RichEditor.vue'),
  errorComponent: {
    render: () =>
      h(
        'p',
        { role: 'alert', class: 'font-bold text-error' },
        'The editor could not load. Check your connection, then reload the page.',
      ),
  },
  loadingComponent: { render: () => h('p', 'Opening the editor…') },
})
