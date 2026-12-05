/** Legacy #fd-boot loading overlay: breathing Centra mark inside a spinning teal ring. */
export function BootScreen({ text = "Opening Centra…" }: { text?: string }) {
  return (
    <div className="fd-boot" role="status" aria-live="polite">
      <div className="fd-boot-spin" aria-hidden="true">
        <svg className="fd-boot-ring" viewBox="0 0 100 100">
          <circle className="fd-boot-track" cx="50" cy="50" r="46" />
          <circle className="fd-boot-arc" cx="50" cy="50" r="46" />
        </svg>
        <img src="/brand/centra-mark.svg" alt="" />
      </div>
      <p className="text-sm font-medium text-muted">{text}</p>
    </div>
  );
}
