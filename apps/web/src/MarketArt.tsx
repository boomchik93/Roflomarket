import { useId } from 'react';

// Only the illustration depends on the text. No category is assigned to the event.
function artwork(question: string) {
  if (/снег|снеж|мороз|зим[ауы]|снёж/i.test(question)) return 'winter';
  if (/турнир|финал|сборн|матч|спорт|футбол|хокке/i.test(question)) return 'cup';
  if (/спутник|космо|ракет|орбит/i.test(question)) return 'space';
  return 'forecast';
}

function Winter() {
  return <>
    <path d="M0 216L86 160l26 12 74-46 36 19 89-58 38 32 40-15 93 47 64-34 74 40v143H0Z" fill="#ec8591"/>
    <path d="M0 238l138-58 47 17 70-32 99-21 94 32 92-26 80 36v114H0Z" fill="#bc425c"/>
    {Array.from({ length: 31 }, (_, i) =>
      <rect key={i} x={i*21} width="23" y={187-i*37%31} height="110" fill="#992943"/>)}
    <g transform="translate(270,12)">
      <path d="M-21 224V98h42v126" fill="#731b37"/>
      <path d="M-22 98L0 20l22 78z" fill="#fff1df"/>
      <path d="M-15 98L0 22l3 76z" fill="#ef6570"/>
      <path d="M0 6v23M-7 12H7" stroke="#ffe8b1" strokeWidth="2"/>
      <path d="M-28 132l28-38 28 38z" fill="#ffceac"/>
      <path d="M-18 132l18-29 18 29z" fill="#a82841"/>
    </g>
    {[[198,122,.77],[335,102,.86],[279,149,.95],[378,154,.61],[235,165,.65]].map(([x,y,s],i)=>
      <g key={x} transform={'translate('+x+' '+y+') scale('+s+')'}>
        <path d="M0-70v24m-6-15H6" stroke="#ffe1a0" strokeWidth="2.4"/>
        <path d="M-23 13C-51-17-7-28 0-51 8-29 51-16 23 13Z" fill={i%2 ? '#fff1d2' : '#f66e69'}/>
        <path d="M-25 9Q-19-9 13-27M-10 13Q-5-4 26-16M9 13Q14 2 32-4" stroke={i%2 ? '#c13951':'#ffddac'} strokeWidth="6" fill="none"/>
        <path d="M-24 13H24V49L35 60V138H-35V60L-24 49Z" fill="#8d1936"/>
        <path d="M0 14H24V49L35 60V138H0" fill="#54132f"/>
        <path d="M-28 14H28M-34 60H34M-34 68H34" stroke="#ffe3c3" strokeWidth="5"/>
        <path d="M-16 44V29q5-10 10 0v15m13 0V29q5-10 10 0v15M-14 123V91q14-29 28 0v32" fill="#ffb57d"/>
      </g>)}
    <path d="M0 262Q180 194 347 225T620 201V300H0" fill="#66152e"/>
    <path d="M0 263Q180 195 347 226T620 202" fill="none" stroke="#ffd7cc" strokeWidth="5"/>
    {[60,123,155,409,445,506,552,597].map((x,i) =>
      <path key={x} transform={'translate('+x+' '+(142+i*47%70)+') scale('+(1+i%3*.22)+')'}
        d="M0 0L-13 34l7-1-15 30 9-2-17 32h58L12 61l9 2L6 33l7 1Z" fill="#55132c"/>)}
    <path d="M0 266Q145 223 288 255T620 235V300H0" fill="#460e25"/>
  </>;
}

export function MarketArt({ question, small = false }: { question: string; small?: boolean }) {
  const theme = artwork(question);
  const id = useId();
  return <svg className={small ? 'mini-art' : 'hero-art'} viewBox={small ? '130 0 300 300' : '0 0 620 300'}
    preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id={id} x2="0" y2="1">
        <stop stopColor="#ffe7ba"/><stop offset="1" stopColor="#ff8988"/>
      </linearGradient>
    </defs>
    <circle cx="293" cy="155" r="143" fill="#ffb09c" opacity=".16"/>
    <circle cx="293" cy="155" r="119" fill={'url(#'+id+')'}/>
    {theme === 'winter' ? <Winter/> : <g strokeLinejoin="round">
      <g stroke="#ffdac0" strokeWidth="1.6" fill="none" opacity=".7">
        <ellipse cx="296" cy="156" rx="261" ry="76" transform="rotate(-16 296 156)"/>
        <ellipse cx="296" cy="156" rx="244" ry="73" transform="rotate(22 296 156)"/>
      </g>
      {theme === 'cup' ? <g transform="translate(291 140)">
        <path d="M-53-51H-99Q-95 15-49 14M53-51H99Q95 15 49 14" stroke="#921f3e" strokeWidth="14" fill="none"/>
        <path d="M-69-75H69Q67 18 13 40V65L48 78V94H-48V78L-13 65V40Q-67 18-69-75" fill="#711431"/>
        <path d="M-69-75H0V40Q-67 18-69-75" fill="#b72946"/>
        <path d="M0-54l10 21 24 3-17 17 4 24L0 0l-21 11 4-24-17-17 24-3Z" fill="#ffda91"/>
      </g> : theme === 'space' ? <g transform="translate(284 148) rotate(38)">
        <path d="M-26 2L-64 71-25 55H25L64 71 26 2Z" fill="#711431"/>
        <path d="M-31 45Q-48-65 0-112Q48-65 31 45Z" fill="#fff8e9" stroke="#681427" strokeWidth="5"/>
        <path d="M-24-72Q-18-95 0-112Q18-95 24-72M-21 53Q-24 77 0 120Q25 75 21 53" fill="#d63449"/>
        <circle cy="-23" r="19" fill="#54132f" stroke="#d63449" strokeWidth="6"/>
      </g> : <g transform="rotate(-10 285 148)" fill="#6c1330">
        <rect x="206" y="72" width="158" height="158" rx="38"/>
        <path d="M240 157l32 32 59-73" fill="none" stroke="#ffe0ad" strokeWidth="19"/>
      </g>}
    </g>}
    {Array.from({ length: small ? 16 : 94 }, (_, i) =>
      <circle key={i} cx={(i*113+53)%620} cy={i*i*13%293} r={i%5*.43+.65} fill="white" opacity={.35+i%4*.19}/>)}
    {[119,420,479,155,540].map((x,i)=><path key={x} fill="#fff3db" transform={'translate('+x+' '+(40+i*71%125)+')'}
      d="M0-10Q1-1 8 0Q1 1 0 10Q-1 1-8 0Q-1-1 0-10"/>)}
  </svg>;
}
