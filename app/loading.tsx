export default function Loading() {
  return (
    <output className="block h-1 w-full bg-accent/15">
      <span className="block h-full bg-accent motion-safe:animate-pulse" />
      <span className="sr-only">Loading page…</span>
    </output>
  );
}
