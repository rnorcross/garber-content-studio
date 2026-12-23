// Spots sales pitches sent through the body shop contact forms: SEO, web design, advertising,
// business loans and the like. Used on the Spam check page to suggest which old WordPress leads
// are spam; a person confirms before anything is marked. Nothing here changes a lead by itself.

type Rule = { re: RegExp; pts: number; why: string };

// Words a sales pitch uses. Points add up; a real customer rarely scores at all.
const PITCH: Rule[] = [
  { re: /\bs\.?e\.?o\b|search engine (optimi[sz]|rank|result)/i, pts: 4, why: 'SEO' },
  { re: /\b(first|1st|top|front) page (of|on|in) (google|bing|search)|page (one|1) (of|on) google/i, pts: 3, why: 'Google first page' },
  { re: /google (ranking|rankings|maps rank|my business|business profile|search console|reviews? management)|(rank|ranking|rankings|ranked) (higher |better |#?1 )?(on|in) (google|search|bing|maps)/i, pts: 3, why: 'Google ranking' },
  { re: /back ?links?|link ?building|guest post|domain authority|\bDA\b ?\d/i, pts: 4, why: 'Backlinks' },
  { re: /web ?(site)? ?(design|re-?design|developer|development|makeover|revamp|build)|(new|modern|mobile[- ]friendly|better) website|website (design|redesign|development|audit|traffic|speed)/i, pts: 3, why: 'Web design' },
  { re: /(digital|online|internet|social media|email|video|content) marketing|marketing (agency|services?|team|company|firm|strategy|campaign|expert|solutions?)/i, pts: 3, why: 'Marketing services' },
  { re: /social media (management|manager|posts|presence|growth|followers)|(instagram|facebook|tiktok) (followers|growth|ads)/i, pts: 3, why: 'Social media' },
  { re: /\b(ppc|pay[- ]per[- ]click|google ads (management|campaign|expert)|ad (campaigns?|spend)|advertis(e|ing) (on|with|space|opportunit|package)|sponsored (post|listing))\b/i, pts: 4, why: 'Advertising' },
  { re: /lead (gen|generation)|(more|qualified|new|exclusive) (leads|customers|clients|calls|appointments|traffic)\b|(organic|targeted|website|web) traffic/i, pts: 3, why: 'Leads / traffic pitch' },
  { re: /(business|merchant|working capital|small business|sba) (funding|loans?|financing|cash advance|line of credit)|cash advance|pre-?approved for \$|funding (offer|approval)/i, pts: 4, why: 'Business funding' },
  { re: /unsubscribe|opt[- ]?out|reply (with )?["“']?(stop|no|remove|unsubscribe)|to be removed|do not wish to receive/i, pts: 4, why: 'Unsubscribe line' },
  { re: /explainer video|animated video|virtual assistant|outsourc|offshore|app development|mobile app (for|development)|ai (chat ?bot|receptionist|agent|voice)|chat ?bot for your|answering service/i, pts: 3, why: 'Services pitch' },
  { re: /\b(crypto|bitcoin|forex|investment opportunit)/i, pts: 4, why: 'Crypto / investment' },
  { re: /(i|we) (came across|found|was (looking at|on|checking)|were (looking at|on)|noticed|visited|reviewed|checked out|analy[sz]ed) your (web ?site|site|business|company|online|google|listing|profile)/i, pts: 2, why: '“I came across your website”' },
  { re: /your (web ?site|site|online presence|google listing|business listing) (is|isn'?t|could|has|was|needs|does|doesn'?t|lacks|ranks|appears)/i, pts: 2, why: 'Comments on your website' },
  { re: /(free|quick|complimentary|no[- ]cost) (audit|analysis|report|proposal|consultation|quote|demo|strategy|trial)|book a (call|demo|meeting)|schedule a (quick |short )?(call|demo|meeting|zoom)|(15|10|20)[- ]minute (call|chat|zoom)/i, pts: 2, why: 'Free audit / book a call' },
  { re: /(increase|boost|improve|grow|double|triple) (your )?(sales|revenue|ranking|rankings|visibility|online presence|business|reviews|conversions|customer base)/i, pts: 2, why: '“Grow your business”' },
  { re: /(business owner|small business|your (company|brand|business)'?s?|our (agency|company|team) (specializ|help|work))/i, pts: 1, why: 'Business-to-business wording' },
  { re: /\b(ranking|rankings|keywords?|google maps|marketing|advertising|leads)\b/i, pts: 1, why: 'Marketing words' },
  { re: /https?:\/\/|www\.[a-z]/i, pts: 1, why: 'Link in message' },
  { re: /[\u0400-\u04FF\u4E00-\u9FFF]/, pts: 3, why: 'Foreign script' },
];

// What a real customer writes about: their own car, damage, insurance, an appointment.
const CUSTOMER: Rule[] = [
  { re: /\bmy (car|truck|vehicle|van|suv|jeep|wife'?s|husband'?s|son'?s|daughter'?s|insurance|claim|bumper|door|hood|fender|windshield|mirror|tail ?light|head ?light)\b/i, pts: -4, why: 'Talks about their vehicle' },
  { re: /\b(bumper|fender|quarter panel|tail ?gate|tail ?light|head ?light|windshield|side mirror|dent|dents|scratch|scratches|rust|frame damage|airbag|deer|hail|rear[- ]?ended|t-?boned|got hit|was hit|backed into|fender bender)\b/i, pts: -3, why: 'Describes damage' },
  { re: /\b(adjuster|claim (number|#|no)|state farm|progressive|allstate|geico|auto[- ]owners|farm bureau|liberty mutual|usaa|nationwide|frankenmuth|hastings|citizens|ameriprise|travelers|esurance|farmers|the hartford|safeco|amica|erie)\b/i, pts: -3, why: 'Insurance details' },
  { re: /\b(19[89]\d|20[0-3]\d) (chev|chevy|chevrolet|gmc|buick|cadillac|ford|dodge|ram|jeep|chrysler|toyota|honda|nissan|hyundai|kia|subaru|mazda|vw|volkswagen|bmw|audi|lexus|acura|tesla|volvo)/i, pts: -3, why: 'Gives a year and make' },
  { re: /\b(tow|towed|towing|rental car|loaner|drop (it|my) off|pick (it|my car) up|appointment|estimate for|how much (to|would|does|for)|quote (to|for) (fix|repair)|is my car|when will|status of)\b/i, pts: -2, why: 'Customer question' },
];

export type SpamVerdict = { score: number; reasons: string[] };

/** Scores a lead's text. 4 and up: spam. 2–3: maybe. Below 2: a customer. */
export function spamScore(text: string): SpamVerdict {
  const t = (text || '').slice(0, 8000);
  let score = 0;
  const reasons: string[] = [];
  for (const r of PITCH) if (r.re.test(t)) { score += r.pts; reasons.push(r.why); }
  for (const r of CUSTOMER) if (r.re.test(t)) { score += r.pts; reasons.push(r.why); }
  return { score, reasons };
}

export const SPAM_AT = 4;
export const MAYBE_AT = 2;

/** The text to judge: what they wrote plus their name and email (pitches often come from agencies). */
export function leadText(p: { message?: string; summary?: string; customer?: { fullName?: string; email?: string } }) {
  const body = p.message || (p.summary ?? '').split('\n').filter((l) => !/^(From WordPress|Name:|Phone:|Email:|Submitted:|From:)/.test(l)).join('\n');
  return [body, p.customer?.fullName, p.customer?.email].filter(Boolean).join('\n');
}
