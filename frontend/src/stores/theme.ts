import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useThemeStore = defineStore('theme', () => {
  const dark = ref(localStorage.getItem('theme') === 'dark')

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', dark.value ? 'dark' : 'light')
    localStorage.setItem('theme', dark.value ? 'dark' : 'light')
  }

  function toggleTheme() {
    dark.value = !dark.value
    applyTheme()
  }

  // Apply on store creation
  applyTheme()

  return { dark, toggleTheme, applyTheme }
})
