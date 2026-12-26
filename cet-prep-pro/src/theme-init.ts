try {
  const theme = localStorage.getItem('cetNovaTheme') === 'dark' ? 'dark' : 'light'
  document.documentElement.dataset.theme = theme
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.documentElement.classList.toggle('light', theme === 'light')
  document.documentElement.style.colorScheme = theme
  if (theme === 'dark') {
    const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (themeColor) themeColor.content = '#0B1120'
  }
} catch {
  document.documentElement.dataset.theme = 'light'
}
