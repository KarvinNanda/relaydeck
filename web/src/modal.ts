// What every modal dialog needs: Tab stays inside, the page behind does not
// scroll, and closing gives the focus back to the control that opened it.
import { onBeforeUnmount, onMounted, type Ref } from 'vue'

export function useModal(box: Ref<HTMLElement | null>, first: () => HTMLElement | null | undefined) {
  let returnFocus: HTMLElement | null = null
  // On a phone the page is taller than the screen. The old value is put back.
  let bodyOverflow: string | null = null

  onMounted(() => {
    returnFocus = document.activeElement as HTMLElement | null
    bodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    first()?.focus()
  })
  onBeforeUnmount(() => {
    if (bodyOverflow !== null) document.body.style.overflow = bodyOverflow
    returnFocus?.focus?.()
  })

  // trap is the keydown handler of the dialog box.
  function trap(ev: KeyboardEvent): void {
    if (ev.key !== 'Tab' || !box.value) return
    const items = [...box.value.querySelectorAll<HTMLElement>('input, select, button')].filter((el) => !el.hasAttribute('disabled'))
    if (items.length === 0) return
    const start = items[0]
    const end = items[items.length - 1]
    if (ev.shiftKey && document.activeElement === start) {
      ev.preventDefault()
      end.focus()
    } else if (!ev.shiftKey && document.activeElement === end) {
      ev.preventDefault()
      start.focus()
    }
  }
  return { trap }
}
