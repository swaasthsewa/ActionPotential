// The element id a #fragment names, for HashTarget (CR2-R15.1). Only plain ids (letters, digits, - and _) are used, so a
// crafted fragment cannot become a selector or markup. Pure, in a .ts file so the unit tests can load it.
export function hashTargetId(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return /^[A-Za-z][\w-]{0,79}$/.test(id) ? id : null;
}
