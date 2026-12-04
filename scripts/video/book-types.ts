// The shapes of the screenshot book (docs/manual), shared by the journeys that record it (tests/video/book.ts) and the script
// that builds the manual from it (scripts/video/manual.ts). Kept under scripts/ because the Docker image leaves tests/ out
// and type-checks scripts/.

export interface Person {
  /** Short id for file names, for example "owner". */
  id: string;
  /** How the book names them, for example "Sanjay, the owner". */
  name: string;
  /** What they do in the product, in one line. */
  role: string;
}

export interface Journey {
  id: string;
  title: string;
  /** One paragraph: who, where, and what they want done. */
  story: string;
  people: Person[];
}

export interface BookStep {
  n: number;
  person: string;
  title: string;
  text: string;
  image: string | null;
}

export interface BookFile {
  journey: Journey;
  steps: BookStep[];
  run: number;
}
