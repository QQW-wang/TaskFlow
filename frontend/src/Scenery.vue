<template>
  <svg viewBox="0 0 640 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true" class="scene">
    <defs>
      <linearGradient id="sky" x2="0" y2="1">
        <stop stop-color="#938bfa" />
        <stop offset=".62" stop-color="#f5c6db" />
        <stop offset="1" stop-color="#ffdfc8" />
      </linearGradient>
      <linearGradient id="front" x2=".9" y2=".2">
        <stop stop-color="#494799" />
        <stop offset="1" stop-color="#28265f" />
      </linearGradient>
      <path id="fir" d="M0 0l-4 14 2-1-5 12 3-1-6 13h20l-6-13 3 1-5-12 2 1Z" />
    </defs>
    <path fill="url(#sky)" d="M0 0H640V300H0Z" />
    <circle cx="422" cy="125" r="85" fill="#fff4df" opacity=".16" />
    <circle cx="422" cy="125" r="54" fill="#fff3db" opacity=".18" />
    <circle cx="422" cy="125" r="39" fill="#fff8d8" />
    <g fill="none" stroke="#655699" stroke-linecap="round" stroke-width="2">
      <path d="M282 106q8-1 12 5 4-7 12-8M324 78q6 0 9 5 3-6 10-7M350 99q4 0 7 4 3-5 8-5" />
    </g>
    <path
      fill="#bd9ddf"
      d="M0 162L128 89 240 163 343 118 393 155 445 145 472 150 583 87 640 119V300H0Z"
    />
    <path
      fill="#8c7cce"
      d="M0 110Q107 112 196 168T350 184L384 187 482 153 527 162 610 132 640 130V300H0Z"
    />
    <path fill="#6862bd" d="M0 200Q120 130 286 200T640 165V300H0Z" />
    <path
      fill="#f5d6ef"
      opacity=".77"
      d="M245 212H480Q376 219 398 228T340 251L257 258Q410 225 334 225Z"
    />
    <path fill="url(#front)" d="M0 161Q119 148 259 224T640 173V300H0Z" />
    <g fill="#312e70">
      <use
        v-for="n in 36"
        :key="n"
        href="#fir"
        :transform="
          'translate(' +
          (454 + n * 5.5) +
          ' ' +
          (251 - n * 1.94 - ((n * 71) % 21)) +
          ') scale(' +
          (0.51 + (n % 5) * 0.17) +
          ')'
        "
      />
    </g>
    <path fill="#242357" d="M0 258Q161 209 316 264T640 217V300H0Z" />
  </svg>
</template>
