<template>
  <svg
    :class="className"
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <path
      d="M12 2C12 7.52285 16.4772 12 22 12C16.4772 12 12 16.4772 12 22C12 16.4772 7.52285 12 2 12C7.52285 12 12 7.52285 12 2Z"
      fill="url(#gemini-grad)"
    />
    <defs>
      <linearGradient
        id="gemini-grad"
        x1="2"
        y1="2"
        x2="22"
        y2="22"
        gradientUnits="userSpaceOnUse"
      >
        <stop stop-color="#4285F4" />
        <stop offset="0.5" stop-color="#9B72CB" />
        <stop offset="1" stop-color="#D96570" />
      </linearGradient>
    </defs>
  </svg>
</template>

<script setup>
defineProps({
  name: { type: String, default: "gemini" },
  className: { type: String, default: "" }
})
</script>
