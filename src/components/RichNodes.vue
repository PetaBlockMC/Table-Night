<script setup lang="ts">
import RichPicture from './RichPicture.vue'
import { WIKI_LINK, type Block, type Inline, type Picture } from '../../shared/richtext'
defineProps<{ nodes: (Block | Inline)[] }>()
const emit = defineEmits<{ page: [id: string] }>()
const TAGS: Record<string, string> = {
  paragraph: 'p',
  bulletList: 'ul',
  orderedList: 'ol',
  listItem: 'li',
  blockquote: 'blockquote',
}
// Titles above the text are h2 or h3, so headings inside it start one lower.
const tag = (n: Block) => (n.type === 'heading' ? (n.attrs?.level === 2 ? 'h3' : 'h4') : TAGS[n.type]!)
const isText = (n: Block | Inline): n is Inline & { text: string } => n.type === 'text'
const picture = (n: Block | Inline) => (n as Block).attrs as Picture['attrs']
const has = (n: Inline, type: string) => !!n.marks?.some((m) => m.type === type)
const href = (n: Inline) => n.marks?.find((m) => m.type === 'link')?.attrs?.href
const page = (n: Inline) => href(n)?.match(WIKI_LINK)?.[1]
const plain = (n: Inline, ...without: string[]): Inline => ({
  ...n,
  marks: n.marks?.filter((m) => !without.includes(m.type)),
})
</script>
<template>
  <template v-for="(n, i) in nodes" :key="i"
    ><template v-if="isText(n)"
      ><button v-if="page(n)" type="button" class="link text-left" @click="emit('page', page(n)!)">
        <RichNodes :nodes="[plain(n, 'link')]" /></button
      ><a v-else-if="href(n)" :href="href(n)" target="_blank" rel="noopener noreferrer nofollow" class="link"
        ><RichNodes :nodes="[plain(n, 'link')]" /></a
      ><strong v-else-if="has(n, 'bold')"><RichNodes :nodes="[plain(n, 'bold')]" /></strong
      ><em v-else-if="has(n, 'italic')">{{ n.text }}</em
      ><template v-else>{{ n.text }}</template></template
    ><br v-else-if="n.type === 'hardBreak'" />
    <hr v-else-if="n.type === 'horizontalRule'" />
    <RichPicture v-else-if="n.type === 'picture'" v-bind="picture(n)" :key="picture(n).id" /><component
      :is="tag(n as Block)"
      v-else
      ><RichNodes v-if="(n as Block).content" :nodes="(n as Block).content!" @page="emit('page', $event)" /></component
  ></template>
</template>
