export const DeviceModeIcon = ({ device }) => device === 'honeywell'
  ? (
    <img
      className="device-mode-image device-mode-image-honeywell"
      src={`${import.meta.env.BASE_URL}icons/honeywell-scanner.png`}
      alt=""
      aria-hidden="true"
    />
  )
  : device === 'smartphone'
    ? (
      <img
        className="device-mode-image device-mode-image-smartphone"
        src={`${import.meta.env.BASE_URL}icons/smartphone.png`}
        alt=""
        aria-hidden="true"
      />
    )
    : device === 'tablet'
      ? (
      <svg className="device-mode-tablet" viewBox="0 0 32 18" aria-hidden="true" focusable="false">
        <rect x="1" y=".5" width="30" height="17" rx="2" />
        <path d="M3 2h26v14.625H3z" />
      </svg>
    )
      : (
      <img
        className="device-mode-image"
        src={`${import.meta.env.BASE_URL}icons/computer.png`}
        alt=""
        aria-hidden="true"
      />
      )

export const TrashIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5" />
  </svg>
)
export const ClosedEyeIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8" />
  </svg>
)
export const PencilIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
  </svg>
)
export const SaveIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M4 3h13l4 4v14H3V3h1Z" />
    <path d="M7 3v6h10V3M7 21v-8h10v8" />
  </svg>
)
export const SavedIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <circle cx="12" cy="12" r="9" />
    <path d="m8 12 2.5 2.5L16 9" />
  </svg>
)
export const CoilListIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M4 5h16v14H4zM7 5v14m10-14v14M7 8h10M7 12h10M7 16h10" />
  </svg>
)
export const ForkliftIcon = ({ weather, isNight }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M4 3v14m0-12h8l3 7m-6 0h8l2 3v3H6" />
    <path d="M16 8h4v10m-4-6h4M3 21h19" />
    <circle cx="7" cy="18" r="2" />
    <circle cx="16" cy="18" r="2" />
    {isNight && <path className="loading-moon" d="M20.5 1.5a3.5 3.5 0 1 0 1.2 6.8 4 4 0 0 1-1.2-6.8Z" />}
    {weather === 'rain' && (
      <g className="loading-weather-particles loading-weather-rain">
        <path className="loading-weather-particle" d="m15 1-.8 2" />
        <path className="loading-weather-particle loading-weather-particle-delay-1" d="m18.5 1-.8 2" />
        <path className="loading-weather-particle loading-weather-particle-delay-2" d="m22 1-.8 2" />
      </g>
    )}
    {weather === 'snow' && (
      <g className="loading-weather-particles loading-weather-snow">
        <path className="loading-weather-particle" d="M15.5 1v3m-1.5-1.5h3m-2.56-1.06 2.12 2.12m0-2.12-2.12 2.12" />
        <path className="loading-weather-particle loading-weather-particle-delay-1" d="M20 0v3m-1.5-1.5h3m-2.56-1.06 2.12 2.12m0-2.12-2.12 2.12" />
      </g>
    )}
  </svg>
)
export const LocomotiveIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M3 17V9h3V5h3v4h5l5 4v4H3zM10 9v4h7M16 5h2v4" />
    <circle cx="7" cy="18" r="2" />
    <circle cx="17" cy="18" r="2" />
    <path d="M2 22h20" />
  </svg>
)
export const NewRameIcon = () => (
  <svg viewBox="0 0 32 24" aria-hidden="true" focusable="false">
    <path d="M2 17V9h3V5h3v4h5l5 4v4H2zM8 9v4h7" />
    <circle cx="6" cy="18" r="2" />
    <circle cx="15" cy="18" r="2" />
    <path d="M25 5v8m-4-4h8" />
  </svg>
)
export const CloseRameIcon = () => (
  <svg viewBox="0 0 32 24" aria-hidden="true" focusable="false">
    <path d="m2 8 9-5 9 5v2H2zM4 10v10m7-10v10m7-10v10M1 21h20" />
    <path d="M15 14h13m-4-4 4 4-4 4" />
  </svg>
)
export const SeasonalPaletteIcon = ({ type }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {type === 'sun' && (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" />
      </>
    )}
    {type === 'cloud' && (
      <path d="M6 18h11a4 4 0 0 0 .4-8A5.5 5.5 0 0 0 7 8.5 4.75 4.75 0 0 0 6 18Z" />
    )}
    {type === 'snow' && (
      <>
        <path d="M12 2v20M3.34 7l17.32 10M3.34 17 20.66 7" />
        <path d="m9 4 3 2 3-2m-6 16 3-2 3 2M4 10l3-1 1-3m12 11-3 1-1 3M4 14l3 1 1 3m12-8-3-1-1-3" />
      </>
    )}
    {type === 'leaf' && (
      <>
        <path d="M20 4C11 4 5 6 4 12c-1 5 4 8 8 6 5-2 7-8 8-14Z" />
        <path d="M4 20c3-5 7-8 12-11" />
      </>
    )}
  </svg>
)
export const StationIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="m2 9 10-6 10 6M4 10h16v10H4zM2 22h20" />
    <path d="M7 13h4v4H7zm7 0h3v7h-3z" />
  </svg>
)
export const HistoryScrollIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M7 3h12v17H7a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zm0 0a2 2 0 0 0-2 2v12a2 2 0 0 1 2-2h12" />
    <path d="M9 7h7m-7 4h7" />
  </svg>
)
export const LogoutIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M13 3H5v18h8M10 12h11m-4-4 4 4-4 4" />
  </svg>
)
export const InstallIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4" />
  </svg>
)
