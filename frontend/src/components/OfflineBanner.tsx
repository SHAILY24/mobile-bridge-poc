interface Props {
  message?: string;
}
export function OfflineBanner({ message }: Props) {
  return (
    <div className="offline-banner">
      <span className="status-dot off" />
      Backend unreachable. {message ?? "The API is not responding right now. This page is running in demo-shell mode."}
    </div>
  );
}
