// Made-up shop names and the words and colours of the signboard layouts. No real brands.
export const SIGN_LAYOUTS = ['plain', 'huge', 'english', 'emblem', 'split', 'product', 'address', 'cutout', 'sponsor', 'list'] as const
export type SignLayout = (typeof SIGN_LAYOUTS)[number] | 'vertical'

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
  english: [['#111418', '#ffffff', '#e8452c'], ['#f4f2ea', '#163f8c', '#e06a12'], ['#d8481c', '#ffffff', '#20160f']],
  emblem: [['#eef0e8', '#17603a', '#d9401f'], ['#163a6b', '#ffffff', '#f2b51d'], ['#f3e9cf', '#8a1c14', '#1d5a3a']],
  split: [['#f1efe6', '#1d3f86', '#c4261d'], ['#f4e7c4', '#155c33', '#d8701a'], ['#ffffff', '#6a1f7a', '#1c7ea8']],
  product: [['#c8241c', '#ffffff', '#ffd23a'], ['#1668b0', '#ffffff', '#ffe25a'], ['#f2b514', '#3a1606', '#b3261e']],
  address: [['#f4f3ee', '#b01f1a', '#1c3668'], ['#f1f2ec', '#14603a', '#33302c'], ['#f6f1e2', '#1c3f8f', '#8a1c14']],
  cutout: [['#2b2724', '#e9c25a', '#6e5320'], ['#1b2630', '#e8e8e4', '#4a5258'], ['#3a1c18', '#f1e6d0', '#7a4a30']],
  sponsor: [['#f4f2ea', '#8c1812', '#1464a8'], ['#fdf6dc', '#163a6b', '#c8281e'], ['#ffffff', '#145c34', '#d8641a']],
  list: [['#f2f1ea', '#1b2f66', '#a81f1a'], ['#10456e', '#ffffff', '#ffd84a'], ['#fbf4d8', '#5a1a10', '#155c33']],
  vertical: [['#c4261d', '#ffffff', '#ffd23a'], ['#f4f2ea', '#1d3f86', '#c4261d'], ['#176a44', '#ffffff', '#ffe27a']],
}
