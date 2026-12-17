/** A page that is slow to arrive: the shell stays, only the workspace shows it is working. */
export function PagePending() {
  return (
    <div className="flex h-full min-h-40 flex-1 items-center justify-center" role="status">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-border-strong border-t-accent motion-reduce:animate-none" aria-hidden="true" />
      <span className="sr-only">Loading</span>
    </div>
  );
}
