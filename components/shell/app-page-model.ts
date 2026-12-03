// The class list of AppPage's <main> (CR2-R6.1): V1 wrap, the legacy flow rules of app/auth.css, the page's own class. Pure,
// in a .ts file so the unit tests can load it.
export function appPageClass(className?: string): string {
  return ["ap-wrap", "app-page", "ap-page", className ?? ""].filter((c) => c !== "").join(" ");
}
