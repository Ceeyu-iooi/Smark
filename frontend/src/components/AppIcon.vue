<script setup>
defineProps({ name: String, size: { type: Number, default: 20 } });
const paths = {
  duplicate:"M8 8h12v13H8z M4 16V4h11",
  repeatAnswer:"M20 5v5h-5 M20 10a8 8 0 1 0-.8 6",
  spark:"M10 4Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 4 M18 2v6 M15 5h6",
  rows:'M4 6h16M4 12h16M4 18h16',
  batch:'M3 6l2 2 4-5M12 6h9M3 16l2 2 4-5M12 16h9',
  logout:'M10 4H4v16h6M10 12h12M17 7l5 5-5 5',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  pin: 'M9 3h6 M10 3v6l-4 4v2h12v-2l-4-4V3 M12 15v7',
  trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
  panel: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2z M9 3v18',
  down: 'M6 9l6 6 6-6',
  overview: 'M3 3h7v8H3z M14 3h7v5h-7z M3 15h7v6H3z M14 12h7v9h-7z',
  undo:'M8 4L3 9l5 5M3 9h12a6 6 0 0 1 0 12',
  redo:'M16 4l5 5-5 5m5-5H9a6 6 0 0 0 0 12',
  pen: 'M4 16L17 3l4 4L8 20l-5 1z M14 6l4 4',
  keyboard: 'M2 5h20v14H2z M6 9h.01 M10 9h.01 M14 9h.01 M18 9h.01 M6 13h.01 M10 13h8',
  bell: 'M5 17h14l-2-3V9a5 5 0 0 0-10 0v5z M10 21h4',
  segmentation: 'M4 5h6v14H4z M14 5h6v14h-6z',
  keywords: 'M14 4a6 6 0 1 1-4 10l-6 6H2v-3l6-6a6 6 0 0 1 6-7 M16 7h.01',
  pos: 'M3 5h18 M7 5v14 M3 19h8 M15 10h6 M18 10v9',
  ner: 'M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M5 21v-3a7 7 0 0 1 14 0v3',
  paragraphs: 'M5 4h14 M5 8h14 M5 14h14 M5 18h10',
  relations: 'M7 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M23 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M7 7l10 9',
  events: 'M4 5h16v16H4z M8 2v6 M16 2v6 M8 13h8 M8 17h5',
  sentiment: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M8 9h.01 M16 9h.01 M8 15q4 4 8 0',
  intent: 'M4 20L20 4 M10 4h10v10',
  semantic: 'M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3z M12 6v15',
  errors: 'M12 3L2 21h20z M12 9v5 M12 18h.01',
  library: "M3 4h5v16H3z M10 4h5v16h-5z M17 5l4-1 3 15-4 1z",
  annotate: "M4 20h16 M6 16l1-4L17 2l4 4-10 10z M14 5l4 4",
  jobs: "M12 8v5l3 2 M20 12a8 8 0 1 1-3-6 M16 3v5h5",
  chart: "M4 20V11h4v9 M10 20V4h4v16 M16 20v-7h4v7",
  settings:
    "M10 3Q12 1 14 3L15 5L18 5Q21 5 21 8L20 10Q23 12 20 14L21 16Q21 19 18 19L15 19L14 21Q12 23 10 21L9 19L6 19Q3 19 3 16L4 14Q1 12 4 10L3 8Q3 5 6 5L9 5Z M15.5 12a3.5 3.5 0 1 1-7 0a3.5 3.5 0 1 1 7 0",
  code: "M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18",
  search: "M17 17l5 5 M19 10a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  plus: "M12 4v16 M4 12h16",
  import: "M12 2v13 M7 10l5 5 5-5 M4 16v6h16v-6",
  arrow: "M4 12h16 M14 6l6 6-6 6",
  exit: "M11 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6 M9 12h12m-4-4 4 4-4 4",
  close: "M5 5l14 14 M19 5L5 19",
  check: "M4 12l5 5L20 6",
  play: "M7 3l14 9-14 9z",
  file: "M5 2h9l5 5v15H5z M14 2v6h5 M8 12h8 M8 16h6",
  layers: "M12 2L2 7l10 5 10-5z M2 12l10 5 10-5 M2 17l10 5 10-5",
  sun: "M12 3v2 M12 19v2 M3 12h2 M19 12h2 M5.6 5.6L7 7 M17 17l1.4 1.4 M18.4 5.6L17 7 M7 17l-1.4 1.4 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  moon: "M20 15A8 8 0 0 1 9 4a8 8 0 1 0 11 11z",
};
</script>
<template>
  <svg
    class="app-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path :d="paths[name] || paths.file" />
  </svg>
</template>
