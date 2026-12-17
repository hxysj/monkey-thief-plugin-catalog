<template>
  <Teleport to="body">
    <div
      v-if="modelValue"
      class="traffic-modal-backdrop"
      @click.self="handleBackdropClick"
    >
      <div
        class="traffic-modal-panel"
        role="dialog"
        aria-modal="true"
        :style="{ width: width }"
      >
        <header class="traffic-modal-head">
          <h3 class="traffic-modal-title">{{ title }}</h3>
          <button
            v-if="showClose"
            class="traffic-modal-close"
            type="button"
            aria-label="关闭"
            @click="requestClose"
          >
            <X :size="16" />
          </button>
        </header>
        <div class="traffic-modal-body">
          <slot />
        </div>
        <footer v-if="$slots.footer" class="traffic-modal-foot">
          <slot name="footer" />
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { onBeforeUnmount, onMounted } from "vue"
import { X } from "lucide-vue-next"

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  title: { type: String, default: "" },
  width: { type: String, default: "520px" },
  closeOnClickModal: { type: Boolean, default: true },
  closeOnPressEscape: { type: Boolean, default: true },
  showClose: { type: Boolean, default: true }
})

const emit = defineEmits(["update:modelValue"])

function requestClose() {
  emit("update:modelValue", false)
}

function handleBackdropClick() {
  if (props.closeOnClickModal) {
    requestClose()
  }
}

function handleKeydown(event) {
  if (event.key === "Escape" && props.modelValue && props.closeOnPressEscape) {
    requestClose()
  }
}

onMounted(() => {
  window.addEventListener("keydown", handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleKeydown)
})
</script>

<style scoped lang="less">
.traffic-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(15, 23, 42, 0.48);

  .traffic-modal-panel {
    display: flex;
    max-width: calc(100vw - 40px);
    max-height: calc(100vh - 48px);
    flex-direction: column;
    overflow: hidden;
    border: 1px solid var(--color-line);
    border-radius: 12px;
    background: var(--color-panel);
    box-shadow: 0 20px 44px rgba(15, 23, 42, 0.2);

    .traffic-modal-head {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 18px;
      border-bottom: 1px solid var(--color-line);

      .traffic-modal-title {
        margin: 0;
        color: var(--color-text);
        font-size: var(--font-size-lg);
      }

      .traffic-modal-close {
        display: inline-flex;
        width: 30px;
        height: 30px;
        flex: none;
        align-items: center;
        justify-content: center;
        padding: 0;
        border: 1px solid var(--color-line);
        border-radius: 7px;
        background: var(--color-panel);
        color: var(--color-text-muted);
        cursor: pointer;

        &:hover {
          border-color: var(--color-line-strong);
          color: var(--color-text);
        }
      }
    }

    .traffic-modal-body {
      min-height: 0;
      flex: 1;
      overflow: auto;
      padding: 16px 18px;
    }

    .traffic-modal-foot {
      flex: none;
      padding: 12px 18px 16px;
      border-top: 1px solid var(--color-line);
      background: var(--color-panel);
    }
  }
}
</style>
