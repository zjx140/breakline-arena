const paths={
  copy:'M9 9h12v12H9z M5 15H3V3h12v2',
  crown:'M3 6l5 4 4-7 4 7 5-4-2 11H5z M6 21h12',
  exit:'M10 3H4v18h6 M9 12h12 M16 7l5 5-5 5',
  timer:'M10 2h4 M12 6a8 8 0 1 0 .01 0 M12 10v4l3 1 M18 7l2-2',
  search:'M17 10a7 7 0 11-14 0 7 7 0 0114 0M15 15l6 6',
  refresh:'M20 10a8 8 0 10-.75 6M20 4v6h-6',
  shield:'M12 2 3.5 5v6c0 5.2 4 8.7 8.5 11 4.5-2.3 8.5-5.8 8.5-11V5z M8 11l3 3 5-5',
  music:'M9 17V5l12-3v12 M9 8l12-3 M9 17a3.5 3 0 11-7 0 3.5 3 0 017 0 M21 14a3.5 3 0 11-7 0 3.5 3 0 017 0',
  focus:'M12 2 22 12 12 22 2 12z M12 8l4 4-4 4-4-4z',
  steady:'M12 2 21 7v10l-9 5-9-5V7z M6 12h12 M9 9h6m-6 6h6',
  quiet:'M2 11v2m4-6v10m4-14v18m4-14v10m4-8v6m4-4v2',
  gear:'M3 6h18v14H3z M9 6V3h6v3 M3 11h18 M9 10v3m6-3v3',
  pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1116 0z M15 10a3 3 0 11-6 0 3 3 0 016 0',
  volume:'M11 3 5.5 8H2v8h3.5l5.5 5z M15 8q4 4 0 8 M18 4q8 8 0 16',
  mute:'M11 3 5.5 8H2v8h3.5l5.5 5z M16 9l6 6m0-6-6 6',
  edit:'M4 16 17 3l4 4L8 20l-5 1z M14 6l4 4',
  settings:'M10 2h4l.8 2.7 2.4 1.4 2.7-.5 2 3.5-1.8 2v2.3l1.6 1.9-2 3.4-2.6-.5-2.3 1.3L14 22h-4l-.8-2.5-2.3-1.3-2.6.5-2-3.4 1.6-1.9v-2.3l-1.8-2 2-3.5 2.7.5 2.4-1.4z M15.5 12a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0',
  bot:'M6 6h12l3 3v10H3V9z M12 3v3 M8.5 11v3m7-3v3 M1 11v4m22-4v4',
  lan:'M15 6.5a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0 M4 21v-3a6 5 0 016-5h3a6 5 0 016 5v3 M18 3q6 4 0 8 M20 13q3 2 3 6',
  down:'M5 9l7 7 7-7',right:'M9 5l7 7-7 7',close:'M5 5l14 14M5 19 19 5',
  key:'M2 5h20v14H2z M6 9h.1m4 0h.1m4 0h.1m4 0h.1 M6 12h.1m4 0h.1m4 0h.1m4 0h.1 M9 15h6',
  expand:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  play:'M5 2 22 12 5 22z',health:'M8 2h8v6h6v8h-6v6H8v-6H2V8h6z',
  check:'M4 12l5 5L20 6', target:'M20 12a8 8 0 11-16 0 8 8 0 0116 0 M12 1v6m0 10v6M1 12h6m10 0h6'
}
export const icon=k=>`<svg viewBox="0 0 24 24" fill="${k==='play'||k==='health'?'currentColor':'none'}" aria-hidden="true" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[k]}"/></svg>`
export function drawIcons(){
  document.querySelectorAll('[data-icon]').forEach(i=>i.innerHTML=icon(i.dataset.icon))
}
