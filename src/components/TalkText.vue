<script lang="ts">
import { h, type FunctionalComponent, type VNodeChild } from 'vue'
import { type Bit, type Part } from '../../shared/talktext'
const TAGS = { b: 'strong', i: 'em', s: 's' }
const draw = (bits: Bit[]): VNodeChild[] =>
  bits.map((b) =>
    b.t === 'text'
      ? b.text
      : b.t === 'code'
        ? h('code', b.text)
        : b.t === 'link'
          ? h('a', { class: 'link', href: b.href, target: '_blank', rel: 'noopener noreferrer nofollow' }, b.text)
          : h(TAGS[b.t], draw(b.bits)),
  )
/** A chat message's words. */
const TalkText: FunctionalComponent<{ parts: Part[] }> = ({ parts }) =>
  h(
    'div',
    { class: 'talk-text' },
    parts.map((p) => (p.t === 'pre' ? h('pre', p.text) : h(p.t === 'quote' ? 'blockquote' : 'p', draw(p.bits)))),
  )
TalkText.props = ['parts']
export default TalkText
</script>
