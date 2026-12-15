// お名前の漢字の書き分け（異体字・旧字）をそろえる。人を合わせる（似ている顧客を探す）ときだけ使い、保存する鍵には使わない。
// エンジン（engine-payment の src/nameVariant.js）と同じ表。直すときは両方をそろえる。
// 全角半角・互換文字（﨑 など）は NFKC でそろうので、ここでは NFKC でそろわない字だけを並べる（左の字を右の字にする）
const PAIRS = "邉辺邊辺髙高嵜崎德徳濵浜濱浜澤沢齋斎齊斎斉斎櫻桜廣広國国嶋島嶌島冨富惠恵眞真槇槙栁柳曾曽條条藏蔵實実壽寿榮栄瀨瀬黑黒增増恆恒莊荘淵渕圓円衞衛會会學学龜亀巖巌峯峰嶽岳譽誉兒児團団來来遙遥";
const MAP = new Map();
for (let i = 0; i < PAIRS.length; i += 2) MAP.set(PAIRS[i], PAIRS[i + 1]);
export const 字をそろえる = (s) => Array.from(String(s || '')).map((ch) => MAP.get(ch) || ch).join('');
