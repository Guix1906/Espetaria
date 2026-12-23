/** Desenhos animados de cada etapa do pedido (SVG 390 x 326). Texto fixo: nada do cliente entra aqui. */
const svg = (inner: string) => `<svg class="sd-sc" viewBox="0 0 390 326" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${inner}</svg>`;
const range = (n: number) => [...Array(n).keys()];

const ticket = (sealed: boolean) => svg(`
  <defs><clipPath id="sd-slot"><rect x="60" y="112" width="270" height="220"/></clipPath></defs>
  <rect y="286" width="390" height="40" fill="#4d0d17"/><g transform="translate(27 44) scale(.86)">
  <rect x="92" y="272" width="206" height="16" rx="8" fill="#3c0810"/>
  <g clip-path="url(#sd-slot)"><g class="${sealed ? '' : 'sd-paper'}">
    <path d="M122 100h146v166l-12 9-12-9-12 9-12-9-13 9-12-9-12 9-12-9-12 9-13-9-12 9-12-9z" fill="#fff3dd"/>
    <path d="M122 100h22v168l-10 7-12-9z" fill="#f0dcc0"/>
    <g fill="#2b070d"><rect x="158" y="134" width="74" height="11" rx="3"/><rect x="142" y="162" width="66" height="7" rx="3"/><rect x="228" y="162" width="24" height="7" rx="3"/><rect x="142" y="180" width="54" height="7" rx="3"/><rect x="228" y="180" width="24" height="7" rx="3"/><rect x="142" y="198" width="72" height="7" rx="3"/><rect x="228" y="198" width="24" height="7" rx="3"/><rect x="142" y="222" width="46" height="11" rx="3"/><rect x="212" y="222" width="40" height="11" rx="3"/></g>
  </g></g>
  <path d="M84 62q0-16 16-16h190q16 0 16 16v54H84z" fill="#2b070d"/>
  <path d="M100 46h190q16 0 16 16v6H84v-6q0-16 16-16z" fill="#4a1a22"/>
  <rect x="106" y="102" width="178" height="12" rx="6" fill="#120204"/>
  <circle cx="276" cy="86" r="6" fill="#8fe08a"/><rect x="106" y="80" width="44" height="12" rx="6" fill="#f6bd4f"/>
  ${sealed ? `<g class="sd-seal"><g transform="rotate(-13 212 208)"><circle cx="212" cy="208" r="55" fill="#c2331f"/><circle cx="212" cy="208" r="47" fill="none" stroke="#fff3dd" stroke-width="3"/><path d="M188 209l17 17 33-37" fill="none" stroke="#fff3dd" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/></g></g>` : ''}</g>`);

const grill = () => svg(`
  <rect y="292" width="390" height="34" fill="#4a0e0a"/>
  ${range(9).map((i) => { const x = 62 + i * 33, h = 34 + (i * 17) % 22; return `<g class="sd-fl" style="--i:${i}"><path d="M${x} 300c-17 0-19-15-10-27 5-7 7-12 6-${h} 14 10 24 27 22 ${h - 8 + 14}-1 9-8 13-18 13z" fill="#f6791f"/><path d="M${x + 1} 300c-8 0-10-8-4-15 3-4 4-7 4-13 8 7 12 14 11 20-1 5-5 8-11 8z" fill="#ffd66b"/></g>`; }).join('')}
  <rect x="40" y="240" width="310" height="16" rx="8" fill="#23090a"/><rect x="40" y="240" width="310" height="6" rx="3" fill="#5a3030"/>
  <rect x="58" y="256" width="12" height="60" fill="#23090a"/><rect x="320" y="256" width="12" height="60" fill="#23090a"/>
  <g class="sd-ly" style="--i:0"><path d="M112 214h166v8q0 18-22 18H134q-22 0-22-18z" fill="#d98a3a"/><path d="M112 214h166v7H112z" fill="#f3c079"/></g>
  <g class="sd-ly" style="--i:1"><path d="M102 214q8-14 22-7 12-11 26 0 12-10 26 0 14-10 28 0 12-10 26 0 14-9 26 1 14-8 24 6-12 11-28 4-14 9-28 0-14 9-28 0-14 9-28 0-14 8-26-1-22 8-40-3z" fill="#7cb342"/></g>
  <g class="sd-ly" style="--i:2"><rect x="110" y="176" width="170" height="28" rx="14" fill="#5b2a17"/><path d="M124 176h142q12 0 14 11H110q2-11 14-11z" fill="#7b3d22"/><path d="M130 193h22M170 196h26M218 192h24" stroke="#3b180b" stroke-width="5" stroke-linecap="round"/></g>
  <g class="sd-ly" style="--i:3"><path d="M106 168h178l-22 10-14 18q-6 8-12 0l-9-16h-52l-10 11q-6 6-11 0l-9-11h-20z" fill="#ffc233"/><path d="M106 168h178l-9 5H116z" fill="#ffe08a"/></g>
  <g class="sd-ly" style="--i:4"><rect x="116" y="156" width="78" height="13" rx="6" fill="#d8402a"/><rect x="197" y="156" width="78" height="13" rx="6" fill="#d8402a"/><path d="M122 159h64M203 159h64" stroke="#f58a6e" stroke-width="3" stroke-linecap="round"/></g>
  <g class="sd-ly" style="--i:5"><path d="M108 156q0-62 87-62t87 62q0 4-6 4H114q-6 0-6-4z" fill="#d98a3a"/><path d="M116 142q6-42 78-43-52 12-60 44-2 7-10 7t-8-8z" fill="#f3c079"/><g fill="#fff3dd"><ellipse cx="178" cy="112" rx="6" ry="3.4" transform="rotate(-20 178 112)"/><ellipse cx="212" cy="108" rx="6" ry="3.4"/><ellipse cx="240" cy="121" rx="6" ry="3.4" transform="rotate(25 240 121)"/><ellipse cx="200" cy="128" rx="6" ry="3.4" transform="rotate(12 200 128)"/><ellipse cx="160" cy="130" rx="6" ry="3.4" transform="rotate(-30 160 130)"/><ellipse cx="256" cy="140" rx="6" ry="3.4" transform="rotate(35 256 140)"/></g></g>`);

const steam = (x: number, y: number, c: string) => range(3).map((i) => `<path class="sd-stm" style="--i:${i}" d="M${x + i * 34} ${y}q-13-14 0-28t0-28" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round"/>`).join('');
const paperBag = (x: number, y: number, k: number) => `<g transform="translate(${x} ${y}) scale(${k})"><path d="M44 8q0-32 36-32t36 32" fill="none" stroke="#2b070d" stroke-width="7"/><path d="M0 0h160l8 168H-8z" fill="#741c2a"/><path d="M128 0h32l8 168h-36z" fill="#560f1b"/><path d="M0 0h160l-6 14-10-8-12 8-12-8-12 8-12-8-12 8-12-8-12 8-12-8-12 8-12-8-12 8-12-8z" fill="#8f2938"/><image href="/brand/logo-sanduba-do-del-288.webp" x="12" y="30" width="112" height="112"/></g>`;

const ready = () => svg(`
  <rect y="284" width="390" height="42" fill="#c9862a"/><ellipse cx="196" cy="288" rx="118" ry="9" fill="#a9691a"/>
  ${steam(160, 92, '#fff3dd')}<g class="sd-bagin">${paperBag(115, 118, 1)}</g>`);

const houses = (dx: number) => `<g transform="translate(${dx})" fill="#2f1f58"><path d="M0 232v-66h44v-26h58v92zM112 232v-48l34-24 34 24v48zM190 232v-96h52v96zM252 232v-44h70v44zM330 232v-72h60v72z"/><g fill="#f6bd4f"><path d="M14 180h12v14H14zM58 154h12v14H58zM78 154h12v14H78zM58 184h12v14H58zM138 194h16v18h-16zM202 150h10v12h-10zM222 150h10v12h-10zM202 176h10v12h-10zM270 202h14v14h-14zM346 176h12v14h-12zM366 200h12v14h-12z"/></g></g>`;
const trees = (dx: number) => `<g transform="translate(${dx})"><path d="M58 254v-56M250 254v-64" stroke="#120a2a" stroke-width="7"/><circle cx="58" cy="184" r="26" fill="#1f4a3c"/><circle cx="50" cy="176" r="15" fill="#2c6450"/><circle cx="250" cy="174" r="30" fill="#1f4a3c"/><circle cx="241" cy="165" r="17" fill="#2c6450"/><path d="M348 254V140q0-12 14-12h10" stroke="#120a2a" stroke-width="6" fill="none"/><rect x="368" y="122" width="22" height="9" rx="4" fill="#ffe08a"/></g>`;
const wheel = (x: number) => `<g class="sd-whl"><circle cx="${x}" cy="262" r="27" fill="#120a1e"/><circle cx="${x}" cy="262" r="17" fill="#cbbfd6"/><circle cx="${x}" cy="262" r="6" fill="#120a1e"/><path d="M${x} 245v34M${x - 17} 262h34" stroke="#120a1e" stroke-width="4"/></g>`;

const ride = () => svg(`
  <circle cx="326" cy="106" r="25" fill="#ffe9bd"/><circle cx="336" cy="99" r="21" fill="#241647"/>
  <g fill="#fff3dd"><circle cx="110" cy="96" r="2.5"/><circle cx="170" cy="56" r="2"/><circle cx="226" cy="98" r="2.5"/><circle cx="352" cy="124" r="2"/><circle cx="44" cy="122" r="2"/></g>
  <g class="sd-far">${houses(0)}${houses(390)}</g><rect y="230" width="390" height="30" fill="#1b1036"/>
  <g class="sd-mid">${trees(0)}${trees(390)}</g>
  <rect y="252" width="390" height="74" fill="#3a2d57"/><rect y="252" width="390" height="5" fill="#57487a"/>
  <g class="sd-road" fill="#fff3dd">${range(7).map((i) => `<rect x="${i * 78}" y="306" width="42" height="6" rx="3"/>`).join('')}</g>
  <ellipse cx="196" cy="291" rx="96" ry="6" fill="#241a3b"/>
  <g stroke="#fff3dd" stroke-width="4" stroke-linecap="round">${[176, 208, 236].map((y, i) => `<path class="sd-wind" style="--i:${i}" d="M20 ${y}h52"/>`).join('')}</g>
  <path d="M287 214l103-20v66z" fill="#ffe9bd" opacity=".28"/>
  <g class="sd-bike">
    <path d="M140 262l34-6h40l26-40" fill="none" stroke="#120a1e" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M262 206l-9-28M262 206l7 54" stroke="#cbbfd6" stroke-width="8" stroke-linecap="round"/>
    <path d="M118 232q4-24 32-26h56l16 18 22-26q14-8 22 8l4 16-24 6-16 26h-56q-12-20-32-20-14 0-24 6z" fill="#c2331f"/><path d="M150 206h56l8 9h-72q3-7 8-9z" fill="#2b070d"/><path d="M222 224l22-26q14-8 22 8l-30 6z" fill="#ef6a4c"/>
    <path d="M250 179l-18-7" stroke="#120a1e" stroke-width="7" stroke-linecap="round"/><circle cx="280" cy="212" r="9" fill="#ffe9bd"/>
    <rect x="96" y="138" width="66" height="64" rx="7" fill="#f6bd4f"/><path d="M96 145q0-7 7-7h52q7 0 7 7v7H96z" fill="#ffd98a"/><image href="/brand/logo-sanduba-do-del-288.webp" x="106" y="153" width="46" height="46"/>
    <path d="M186 206l28 4 2 36" fill="none" stroke="#27407a" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/><path d="M208 250h22" stroke="#120a1e" stroke-width="11" stroke-linecap="round"/>
    <path d="M172 206q-4-46 18-58 20-4 24 16l-8 42z" fill="#fff3dd"/><path d="M172 206q-4-46 18-58-6 28 2 58z" fill="#e2cda9"/>
    <path d="M202 162l18 20 18-6" fill="none" stroke="#fff3dd" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/><circle cx="240" cy="175" r="7" fill="#a5623c"/>
    <path d="M182 128q0-26 25-26t25 24v14q-4 8-14 8h-20q-16 0-16-20z" fill="#c2331f"/><path d="M190 108q8-7 20-6-14 6-18 20-6 0-6-3 1-7 4-11z" fill="#ef6a4c"/><path d="M210 118h22v18h-14q-8 0-8-9z" fill="#120a1e"/><path d="M216 122h12" stroke="#8d86b0" stroke-width="3" stroke-linecap="round"/>
  </g>${wheel(140)}${wheel(269)}`);

const home = () => svg(`
  <rect y="280" width="390" height="46" fill="#b8712a"/>
  <rect x="222" y="66" width="112" height="216" fill="#741c2a"/><rect x="232" y="76" width="92" height="206" fill="#fff3dd"/>
  <path d="M232 76l-46-16v240l46-18z" fill="#c2331f"/><path d="M224 92l-28-8v72l28 2zM224 176l-28 0v78l28-7z" fill="#9b2416"/><circle cx="194" cy="172" r="5" fill="#f6bd4f"/>
  <path d="M232 282h92l28 20H186z" fill="#ffe9bd"/><rect x="346" y="126" width="18" height="30" rx="5" fill="#2b070d"/><path d="M340 126h30l-7-14h-16z" fill="#2b070d"/><circle cx="355" cy="162" r="8" fill="#fff3dd"/>
  <ellipse cx="116" cy="298" rx="78" ry="7" fill="#935416"/><g class="sd-bagin">${paperBag(58, 168, .75)}</g>
  ${range(18).map((i) => `<g class="sd-cf" style="--i:${i}"><rect x="${12 + (i * 67) % 366}" y="0" width="9" height="15" rx="2" fill="${['#c2331f', '#741c2a', '#fff3dd', '#2c6450'][i % 4]}"/></g>`).join('')}`);

export type SceneKey = 'received' | 'confirmed' | 'preparing' | 'ready' | 'onWay' | 'done';
/** Cor do fundo e desenho de cada etapa. */
export const SCENES: Record<SceneKey, { background: string; art: () => string }> = {
  received: { background: '#8a2130', art: () => ticket(false) },
  confirmed: { background: '#8a2130', art: () => ticket(true) },
  preparing: { background: '#a32a16', art: grill },
  ready: { background: '#f0a93a', art: ready },
  onWay: { background: '#241647', art: ride },
  done: { background: '#f0a93a', art: home },
};