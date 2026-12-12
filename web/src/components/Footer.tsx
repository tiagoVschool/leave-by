// Required by the MassDOT developer license: credit the data source, don't
// imply affiliation, don't promise accuracy (design doc 4 and 6.5).
export function Footer() {
  return (
    <footer className="mt-10 border-t border-black/10 pt-4 text-xs leading-relaxed text-neutral-500 dark:border-white/10">
      Data provided by MassDOT/MBTA. Independent student project, not affiliated with the MBTA, MassDOT, or
      Northeastern. Estimates from past data, not guarantees.
    </footer>
  );
}
