document.querySelectorAll('[data-return-home]').forEach(link => {
  link.addEventListener('click', async event => {
    event.preventDefault()
    try {
      const apiBase = new URL('./api/', window.location.href)
      const sessionResponse = await fetch(new URL('me', apiBase))
      if (!sessionResponse.ok) throw new Error('Impossible de vérifier la session.')
      const session = await sessionResponse.json()
      if (session.username === 'test') {
        const logoutResponse = await fetch(new URL('logout', apiBase), { method: 'POST' })
        if (!logoutResponse.ok) throw new Error('Impossible de déconnecter le compte test.')
      }
      window.location.assign(link.href)
    } catch (error) {
      window.alert(error.message || 'Impossible de terminer la déconnexion. Réessayez.')
    }
  })
})
