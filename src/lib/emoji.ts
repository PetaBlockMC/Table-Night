/** The device's own emojis, with words to find them by. */
const GROUPS: [string, string][] = [
  [
    'Adventure',
    '🎲 dice roll d20|⚔️ swords fight battle|🗡️ dagger rogue|🛡️ shield defend|🏹 bow arrow ranger|🪓 axe|🔨 hammer|🪄 wand magic spell|🔮 crystal ball|✨ sparkles magic|🔥 fire burn|⚡ lightning|❄️ ice cold|🌊 water wave|☠️ death poison|💀 skull dead|🐉 dragon|🐲 dragon face|🧙 wizard mage|🧝 elf|🧛 vampire|🧟 zombie undead|🧞 genie|🧚 fairy fey|👹 ogre monster|👺 goblin|👻 ghost|👿 devil|🦹 villain|🥷 ninja rogue|👑 crown king|🏰 castle|🗺️ map|🧭 compass|🏕️ camp|🍺 beer tavern ale|🍻 cheers tavern|🍖 meat food|💰 gold treasure|💎 gem|🪙 coin|🗝️ key|🚪 door|📜 scroll|📖 book|🕯️ candle|⚗️ potion alchemy|🧪 potion|💣 bomb|🪤 trap|🎭 mask|🎻 bard fiddle|🎶 music bard|🙏 pray cleric|🐺 wolf|🐻 bear|🦉 owl|🦇 bat|🐴 horse|🕷️ spider|🐍 snake|🦅 eagle|🌙 moon|☀️ sun|⏳ time',
  ],
  [
    'Faces',
    '😀 grin happy|😄 smile|😁 beam|😂 laugh cry|🤣 rofl laugh|😅 sweat phew|😊 blush|😉 wink|😍 love|😘 kiss|😜 silly|🤪 crazy|🤓 nerd|😎 cool|🥳 party|🤔 think|🤨 eyebrow doubt|😐 neutral|🙄 eye roll|😏 smirk|😬 grimace|😴 sleep|🤤 drool|🥴 dizzy drunk|🤢 sick|🤮 vomit|🤯 mind blown|😳 flushed|🥺 please|😢 sad|😭 cry sob|😤 huff|😠 angry|🤬 swear|😱 scream fear|😨 afraid|🫣 peek|🤫 quiet secret|🤐 zip|😇 angel|😈 evil grin|🤡 clown|💩 poop|🤖 robot|🫠 melt|🫡 salute',
  ],
  [
    'Hands and hearts',
    '👍 yes thumbs up|👎 no thumbs down|👏 clap|🙌 hooray|👋 wave hello bye|🤝 deal handshake|✌️ peace|🤞 luck fingers crossed|🤘 rock|👌 ok|👉 point|☝️ wait one|✊ fist|👊 punch|💪 strong|🤷 shrug|🤦 facepalm|❤️ heart love|🧡 orange heart|💛 yellow heart|💚 green heart|💙 blue heart|💜 purple heart|🖤 black heart|💔 broken heart|💯 hundred|💥 boom|💢 anger|💤 sleep',
  ],
  [
    'Table',
    '✅ yes done check|❌ no cross|❓ question|❗ important|⚠️ warning|🎉 party celebrate|🎂 birthday cake|🍕 pizza|☕ coffee|🍿 popcorn|🍷 wine|🥤 drink|📅 calendar|⏰ alarm clock|🚗 car driving|🏠 home|🎮 game|🎯 target hit|🏆 win trophy|⭐ star|🚀 rocket|👀 eyes look|🧠 brain|💡 idea|📷 camera picture|🔔 bell|🎵 music|🐈 cat|🐕 dog|🦆 duck',
  ],
]
export interface Emoji {
  char: string
  words: string
}
export const EMOJIS: { name: string; list: Emoji[] }[] = GROUPS.map(([name, s]) => ({
  name,
  list: s.split('|').map((x) => {
    const i = x.indexOf(' ')
    return { char: x.slice(0, i), words: x.slice(i + 1) }
  }),
}))
export function findEmojis(q: string) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  return EMOJIS.map((g) => ({
    name: g.name,
    list: g.list.filter((e) =>
      words.every((w) => `${e.words} ${g.name.toLowerCase()}`.split(' ').some((x) => x.startsWith(w))),
    ),
  })).filter((g) => g.list.length)
}
