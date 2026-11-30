<script setup lang="ts">
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'
import { ref } from 'vue'
import PassImage from './PassImage.vue'
import { MAX_CAPTION } from '../../shared/richtext'
const props = defineProps(nodeViewProps)
const gone = ref(false)
const set = (name: 'alt' | 'caption', e: Event) =>
  props.updateAttributes({ [name]: (e.target as HTMLInputElement).value.slice(0, MAX_CAPTION) })
</script>
<template>
  <NodeViewWrapper as="figure" class="picture-node" :class="selected && 'selected'" data-drag-handle>
    <p v-if="gone" class="italic">Picture removed</p>
    <PassImage v-else :id="node.attrs.id" :alt="node.attrs.alt" @gone="gone = true" />
    <div class="grid gap-2 p-2" contenteditable="false">
      <label
        ><span class="text-sm">Describe it for people who can't see it (blank if only decoration)</span
        ><input
          class="input w-full"
          :value="node.attrs.alt"
          :maxlength="MAX_CAPTION"
          @input="set('alt', $event)"
          @keydown.enter.prevent
      /></label>
      <label
        ><span class="text-sm">Caption (optional)</span
        ><input
          class="input w-full"
          :value="node.attrs.caption"
          :maxlength="MAX_CAPTION"
          @input="set('caption', $event)"
          @keydown.enter.prevent
      /></label>
      <button type="button" class="btn btn-sm btn-ghost justify-self-start text-error" @click="deleteNode()">
        Remove picture
      </button>
    </div>
  </NodeViewWrapper>
</template>
