import type { Subject } from '../types.ts';
export const sources = {
  hkeaa:'https://www.hkeaa.edu.hk/en/hkdse/assessment/assessment_framework/',
  subjects:'https://www.hkeaa.edu.hk/en/hkdse/assessment/subject_information/',
  chi:'https://www.edb.gov.hk/tc/curriculum-development/kla/chi-edu/key-stage4.html',
  eng:'https://www.hkeaa.edu.hk/DocLibrary/HKDSE/Subject_Information/eng_lang/2028hkdse-e-elang-9d8.pdf',
  maths:'https://www.edb.gov.hk/en/curriculum-development/kla/ma/curr/index2.html',
  chem:'https://www.edb.gov.hk/attachment/en/curriculum-development/kla/science-edu/Chem_C_and_A_Guide_updated_Eng_22082018.pdf',
};
const a: [string,string,string,string,string,string][] = [
 ['chi','中國語文','Chinese Language','中文','#b87c47','文'],['eng','英國語文','English Language','英文','#5481bb','Aa'],['maths','數學','Mathematics','數學','#8970b3','π'],['chem','化學','Chemistry','化學','#4f9681','⚗'],
 ['csd','公民與社會發展','Citizenship and Social Development','公社','#a28b57','社'],['bio','生物','Biology','生物','#73a164','葉'],['phy','物理','Physics','物理','#6388a0','Φ'],['econ','經濟','Economics','經濟','#bb9156','$'],['bafs','企業、會計與財務概論','Business, Accounting and Financial Studies','企會財','#8f929d','帳'],['ict','資訊及通訊科技','Information and Communication Technology','ICT','#589b9e','⌘'],['geo','地理','Geography','地理','#7e9b68','地'],['chist','中國歷史','Chinese History','中史','#aa7c67','史'],['hist','歷史','History','歷史','#ac916f','史'],['clit','中國文學','Chinese Literature','中文文學','#a67883','詩'],['elit','英語文學','Literature in English','英文文學','#7b8ca4','Lit'],['ers','倫理與宗教','Ethics and Religious Studies','倫理','#9a8ba6','思'],['dat','設計與應用科技','Design and Applied Technology','設計科技','#b88e62','製'],['hmsc','健康管理與社會關懷','Health Management and Social Care','健社','#b17d86','康'],['tl','科技與生活','Technology and Living','科生','#a79363','家'],['music','音樂','Music','音樂','#9b83b4','♫'],['pe','體育','Physical Education','體育','#739a83','跑'],['ths','旅遊與款待','Tourism and Hospitality Studies','旅款','#709dad','旅'],['va','視覺藝術','Visual Arts','視藝','#b47f92','藝'],
];
export const subjects: Subject[] = a.map(([id,name,en,short,color,icon])=>({id,name,en,short,color,icon,category:'A',ready:['chi','eng','maths','chem'].includes(id),source:sources.subjects}));
const appliedGroups: [string,string[]][] = [
 ['創意學習',['文化及創意產品設計','時裝形象設計','室內及活動空間設計','電腦遊戲及動畫設計','數碼漫畫設計與製作','流行音樂製作','舞出新機','劇藝精粹']],
 ['媒體及傳意',['數碼媒體及電台製作','電影製作','數碼廣告','多媒體故事','公關及多媒體傳訊','應用學習（職業英語）— 英語傳意','應用學習（職業英語）— 商業服務英語','應用學習（職業英語）— 服務業專業英語','創意英語 — 文化與旅遊','實用翻譯（漢英）','應用日語及日本文化','生活日語及日本文化','韓語及韓國文化']],
 ['商業、管理及法律',['會計實務','商業數據分析','商業人工智能應用','創新與創業','金融科技入門','KOL 營銷及生成式人工智能','現代物流學','香港執法實務']],
 ['服務',['甜品及咖啡店營運','西式食品製作','機場營運及服務','酒店營運','幼兒成長與發展','幼兒教育','美容學基礎','樂齡科技與服務']],
 ['應用科學',['食品科技及營養','中醫藥學基礎','護理學實務','醫務化驗科學','寵物護理及美容','復康護理實務','應用心理學','實用心理學','運動及體適能教練','運動科學及體適能']],
 ['工程及生產',['數碼建築','電機及能源工程','人工智能與機械人','電腦鑑證科技','網絡安全','電競科技與管理','科技基礎','航空學','鐵路學','無人機及低空經濟']],
 ['應用學習中文',['實用情境中文','溝通中文','實用中文']],
];
appliedGroups.forEach(([group,names],g)=>names.forEach((name,i)=>subjects.push({id:`apl-${g}-${i}`,name,en:'Applied Learning',short:name.slice(0,4),category:'B',group,color:'#7f9d92',icon:'應',ready:false,source:sources.subjects,fromYear:/會計實務|商業人工智能|KOL|機場營運|寵物|無人機|溝通中文/.test(name)?2028:undefined})));
[['French','法語'],['German','德語'],['Japanese','日語'],['Korean','韓語'],['Spanish','西班牙語'],['Urdu','烏爾都語'],['Hindi','印地語']].forEach(([en,name])=>subjects.push({id:`lang-${en.toLowerCase()}`,name,en,short:name,category:'C',ready:false,color:'#7d8fba',icon:'語',fromYear:en==='Hindi'?2028:undefined,source:sources.subjects}));
