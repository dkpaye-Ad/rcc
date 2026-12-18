import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const padTwoDigits = value => String(value).padStart(2, '0')
const buildDate = new Date()
const deploymentTimestamp = `${String(buildDate.getFullYear()).slice(-2)}${padTwoDigits(buildDate.getDate())}${padTwoDigits(buildDate.getMonth() + 1)}:${padTwoDigits(buildDate.getHours())}.${padTwoDigits(buildDate.getMinutes())}.${padTwoDigits(buildDate.getSeconds())}`

export default defineConfig({
  plugins: [react()],
  define: {
    __DEPLOYMENT_TIMESTAMP__: JSON.stringify(deploymentTimestamp)
  }
})
