// Made-up shop names and the words and colours of the signboard layouts. No real brands.
export const SIGN_LAYOUTS = ['plain', 'huge', 'english', 'emblem', 'split', 'product', 'address', 'cutout', 'sponsor', 'list'] as const
export type SignLayout = (typeof SIGN_LAYOUTS)[number] | 'vertical' | 'brand' | 'twotone' | 'banner' | 'food' | 'pharmacy' | 'mobile' | 'hardware' | 'glassfront'

/** Invented sponsors, in the order of their cells in sponsors.webp. */
export const BRANDS = [
  { en: 'CHILL', bn: 'চিল কোলা', slogan: 'এক চুমুকেই ঠান্ডা', bg: '#c4161c', stripe: '#ffd23a', shape: 'wave', plate: '#ffffff', ink: '#b3131a' },
  { en: 'SUNNY', bn: 'সানি ম্যাঙ্গো', slogan: 'আসল আমের স্বাদ', bg: '#ee8410', stripe: '#1f7a3a', shape: 'burst', plate: '#ffe14a', ink: '#14582c' },
  { en: 'ZING', bn: 'জিং লেমন', slogan: 'লেবুর ঝাঁঝালো স্বাদ', bg: '#178a3c', stripe: '#ffe14a', shape: 'slab', plate: '#ffe14a', ink: '#0f5a28' },
  { en: 'CRUNCHI', bn: 'ক্রাঞ্চি বিস্কুট', slogan: 'মচমচে মজা', bg: '#f2b514', stripe: '#c4161c', shape: 'oval', plate: '#c4161c', ink: '#ffffff' },
  { en: 'SONALI', bn: 'সোনালী চা', slogan: 'সতেজ দিনের শুরু', bg: '#14603a', stripe: '#e8b522', shape: 'oval', plate: '#f2c94c', ink: '#14482c' },
  { en: 'FENA-X', bn: 'ফেনা-এক্স', slogan: 'ঝকঝকে পরিষ্কার', bg: '#1668b0', stripe: '#ffe25a', shape: 'burst', plate: '#ffffff', ink: '#14528c' },
] as const
export type Brand = (typeof BRANDS)[number]

export const NAMES: [string, string][] = [
  ['রুপালি ভোর স্টোর', 'RUPALI VOR'],
  ['নোঙর ভ্যারাইটি', 'NONGOR VARIETY'],
  ['আপন উঠান', 'APON UTHAN'],
  ['তিন জোনাকি ট্রেডার্স', 'TIN JONAKI'],
  ['শাপলা কুঁড়ি স্টোর', 'SHAPLA KURI'],
  ['সবুজ ঘুড়ি', 'SHOBUJ GHURI'],
  ['মায়াবী গ্রাম স্টোর', 'MAYABI GRAM'],
  ['নীল পদ্ম স্টোর', 'NIL PODDO'],
  ['কাঁসার ঘণ্টা ভাণ্ডার', 'KASHAR GHONTA'],
  ['ধানসিঁড়ি স্টোর', 'DHANSHIRI'],
]

export const BN_LINES = [
  'চাল, ডাল, তেল, মসলা',
  'পাইকারী ও খুচরা বিক্রেতা',
  'এখানে সকল প্রকার মুদি মাল পাওয়া যায়',
  'বিস্কুট, চানাচুর, কোমল পানীয়',
  'হোম ডেলিভারী দেওয়া হয়',
  'দোকান নং ১২, মাঝের গলি, উত্তর পাড়া',
  'মোবাইল: ০১০০০-০০০০০০',
  'বাকিতে বিক্রি হয় না',
  'প্রোঃ মোঃ করিম মিয়া',
  'মোবাইল রিচার্জ ও স্টেশনারী',
  'দেশী ও বিদেশী কসমেটিকস',
  'আটা, ময়দা, সুজি, চিনি',
]

/** [board, lettering, second colour] per layout */
export const SIGN_COLOURS: Record<SignLayout, [string, string, string][]> = {
  plain: [['#b3261e', '#fff4e0', '#ffd23a'], ['#1f6b3a', '#f7f7ee', '#f2c230'], ['#1d4e8f', '#ffffff', '#ffd23a'], ['#e8b522', '#182a5c', '#a81f1a']],
  huge: [['#c02a1f', '#ffffff', '#ffe27a'], ['#ecebe2', '#b01f1a', '#1b3f7a'], ['#145c34', '#ffe25a', '#ffffff']],
  english: [['#7c1f1a', '#ffffff', '#ffd23a'], ['#f4f2ea', '#163f8c', '#e06a12'], ['#d8481c', '#ffffff', '#20160f']],
  emblem: [['#eef0e8', '#17603a', '#d9401f'], ['#163a6b', '#ffffff', '#f2b51d'], ['#f3e9cf', '#8a1c14', '#1d5a3a']],
  split: [['#f1efe6', '#1d3f86', '#c4261d'], ['#f4e7c4', '#155c33', '#d8701a'], ['#ffffff', '#6a1f7a', '#1c7ea8']],
  product: [['#c8241c', '#ffffff', '#ffd23a'], ['#1668b0', '#ffffff', '#ffe25a'], ['#f2b514', '#3a1606', '#b3261e']],
  address: [['#f4f3ee', '#b01f1a', '#1c3668'], ['#f1f2ec', '#14603a', '#33302c'], ['#f6f1e2', '#1c3f8f', '#8a1c14']],
  cutout: [['#7a2018', '#ffd972', '#46120c'], ['#1d3f78', '#f4f4ee', '#0f2348'], ['#1f5c40', '#f6e7c0', '#0e3524']],
  sponsor: [['#f4f2ea', '#8c1812', '#1464a8'], ['#fdf6dc', '#163a6b', '#c8281e'], ['#ffffff', '#145c34', '#d8641a']],
  list: [['#f2f1ea', '#1b2f66', '#a81f1a'], ['#10456e', '#ffffff', '#ffd84a'], ['#fbf4d8', '#5a1a10', '#155c33']],
  brand: [['#f6f1e2', '#1d2f66', '#b3261e']],
  twotone: [['#efece0', '#1d4e9f', '#c4261d']],
  banner: [['#cf2f2a', '#f4efe2', '#27357a']],
  food: [['#c92a22', '#fff6e0', '#ffd23a'], ['#f4e7c2', '#b3201a', '#1f6b3a'], ['#1f6b3a', '#fffbe8', '#f2b51d'], ['#f2b514', '#7a1408', '#a81f1a'], ['#1d4e8f', '#ffffff', '#ffd23a'], ['#f7f4ea', '#1d3f86', '#c4261d'], ['#7c1f3a', '#ffeec2', '#f29a1f'], ['#e8641c', '#ffffff', '#5a1a10']],
  vertical: [['#c4261d', '#ffffff', '#ffd23a'], ['#f4f2ea', '#1d3f86', '#c4261d'], ['#176a44', '#ffffff', '#ffe27a']],
  mobile: [['#1d4e8f', '#ffffff', '#ffd23a']],
  hardware: [['#efe9da', '#1f3a70', '#a81f1f']],
  glassfront: [['#22252a', '#f4f1e8', '#d8b25a']],
  pharmacy: [['#efe9da', '#a81f1f', '#1f3a70'], ['#f4f1e8', '#1d3f86', '#c4261d'], ['#f2e9cc', '#1f6b3a', '#b3201a'], ['#1f6b46', '#fffbe8', '#ffd23a'], ['#1d4e8f', '#ffffff', '#ffd23a']],
}
