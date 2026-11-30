// Complete 14-composer piano catalog loader (backed by local catalog_data.json)
// Grades follow a 1-9 scale (1-3 Beginner, 4-6 Intermediate, 7-8 Advanced, 9 Concert)

export const COMPOSERS = [
  { id: 'bach', name: 'Johann Sebastian Bach', short: 'Bach', era: 'Baroque' },
  { id: 'beethoven', name: 'Ludwig van Beethoven', short: 'Beethoven', era: 'Classical' },
  { id: 'brahms', name: 'Johannes Brahms', short: 'Brahms', era: 'Romantic' },
  { id: 'chopin', name: 'Frédéric Chopin', short: 'Chopin', era: 'Romantic' },
  { id: 'czerny', name: 'Carl Czerny', short: 'Czerny', era: 'Classical' },
  { id: 'debussy', name: 'Claude Debussy', short: 'Debussy', era: 'Impressionist' },
  { id: 'liszt', name: 'Franz Liszt', short: 'Liszt', era: 'Romantic' },
  { id: 'mozart', name: 'Wolfgang Amadeus Mozart', short: 'Mozart', era: 'Classical' },
  { id: 'rachmaninoff', name: 'Sergei Rachmaninoff', short: 'Rachmaninoff', era: 'Late Romantic' },
  { id: 'ravel', name: 'Maurice Ravel', short: 'Ravel', era: 'Impressionist' },
  { id: 'satie', name: 'Erik Satie', short: 'Satie', era: 'Impressionist' },
  { id: 'scarlatti', name: 'Domenico Scarlatti', short: 'Scarlatti', era: 'Baroque' },
  { id: 'schubert', name: 'Franz Schubert', short: 'Schubert', era: 'Romantic' },
  { id: 'schumann', name: 'Robert Schumann', short: 'Schumann', era: 'Romantic' },
  { id: 'scriabin', name: 'Alexander Scriabin', short: 'Scriabin', era: 'Late Romantic' },
  { id: 'tchaikovsky', name: 'Pyotr Ilyich Tchaikovsky', short: 'Tchaikovsky', era: 'Romantic' }
];

export const GENRE_ORDER = [
  'Sonatas',
  'Bagatelles',
  'Ballades',
  'Études',
  'Impromptus',
  'Mazurkas',
  'Nocturnes',
  'Polonaises',
  'Preludes',
  'Rondos',
  'Scherzos',
  'Variations',
  'Waltzes',
  'Miscellaneous Solo Works',
  'Transcriptions & Paraphrases',
  'Piano & Orchestra',
  'Sonatas & Sonatinas',
  'Concertos',
  'Preludes & Fugues',
  'Études & Technical Studies',
  'Waltzes & Dances',
  'Impromptus & Moments Musicaux',
  'Ballades, Scherzos & Fantasias',
  'Inventions & Sinfonias',
  'Suites, Partitas & Variations',
  'Character Pieces & Cycles',
  'Other Keyboard Works'
];

export let BUILTIN_PIECES = [];

export async function loadBuiltinCatalog() {
  const res = await fetch('./catalog_data.json');
  if (!res.ok) throw new Error('Failed to load catalog_data.json');
  BUILTIN_PIECES = await res.json();
  return BUILTIN_PIECES;
}

export function inferGenre(title) {
  const t = (title || '').toLowerCase();
  if (/\b(concerto|konzertstück|totentanz|rhapsody on a theme)\b/.test(t)) return 'Concertos';
  if (/\b(sonata|sonatine|sonatina)\b/.test(t)) return 'Sonatas & Sonatinas';
  if (/\b(well-tempered|wtc|fugue|toccata)\b/.test(t)) return 'Preludes & Fugues';
  if (/\b(invention|sinfonia)\b/.test(t)) return 'Inventions & Sinfonias';
  if (/\b(prelude|prélude)\b/.test(t)) return 'Preludes';
  if (/\b(étude|etude|study|studies|dexterity|velocity|mécanisme|exercises)\b/.test(t)) return 'Études & Technical Studies';
  if (/\bnocturne\b/.test(t)) return 'Nocturnes';
  if (/\b(waltz|valse|mazurka|polonaise|minuet|menuet|dance)\b/.test(t)) return 'Waltzes & Dances';
  if (/\b(impromptu|moment musical|moments musicaux)\b/.test(t)) return 'Impromptus & Moments Musicaux';
  if (/\b(ballade|scherzo|fantasia|fantaisie|fantasy|rhapsody|rondo)\b/.test(t)) return 'Ballades, Scherzos & Fantasias';
  if (/\b(suite|partita|variations?|goldberg)\b/.test(t)) return 'Suites, Partitas & Variations';
  return 'Character Pieces & Cycles';
}

export function getOpNoSortKey(piece) {
  if (typeof piece.opNum === 'number') {
    return [piece.opNum, piece.noNum || 0, piece.title || ''];
  }
  const title = piece.title || '';
  const opMatch =
    title.match(/\bOp\.?\s*(\d+)/i) ||
    title.match(/\b(?:BWV|K\.?|KK\.?|D\.?|S\.?|L\.?|M\.?|WoO|B\.?|Anh\.?)\s*(?:Anh\.?\s*)?(\d+)/i);
  const noMatch = title.match(/\b(?:No\.?|#)\s*(\d+)/i);
  const opNum = opMatch ? parseInt(opMatch[1], 10) : 999999;
  const noNum = noMatch ? parseInt(noMatch[1], 10) : 0;
  return [opNum, noNum, title];
}

export function comparePiecesByOpNo(a, b) {
  const [opA, noA, titleA] = getOpNoSortKey(a);
  const [opB, noB, titleB] = getOpNoSortKey(b);
  if (opA !== opB) return opA - opB;
  if (noA !== noB) return noA - noB;
  return titleA.localeCompare(titleB);
}

/**
 * Builds an IMSLP search URL for a piece, stripping movement/nickname clutter
 * so it lands cleanly on the main IMSLP work page.
 */
export function getImslpUrl(piece) {
  const cleanTitle = (piece.title || '')
    .replace(/\s*—\s*(I|II|III|IV|V)\..*$/i, '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s+in\s+[A-G](?:-flat|-sharp|♭|♯)?\s+(?:major|minor)\b/gi, '')
    .replace(/,/g, '')
    .replace(/\b(No|Op|K|S|D|L|M)\.\s+(\d+)/gi, '$1.$2')
    .replace(/\s+/g, ' ')
    .trim();
  const query = `${piece.composer} ${cleanTitle}`.trim();
  return `https://imslp.org/wiki/Special:Search/${encodeURIComponent(query)}`;
}

/**
 * Estimates total focused practice hours to reach Performance Ready,
 * based on ABRSM/RCM/Henle difficulty grade (1-9) and genre/form length.
 */
export function estimatePieceHours(piece) {
  const baseByGrade = {
    1: 6,
    2: 10,
    3: 15,
    4: 25,
    5: 35,
    6: 45,
    7: 70,
    8: 100,
    9: 150
  };
  const grade = Math.max(1, Math.min(9, Number(piece.grade) || 6));
  const base = baseByGrade[grade] || 45;
  const genre = piece.genre || inferGenre(piece.title);
  const title = (piece.title || '').toLowerCase();

  let mult = 1.0;
  if (genre === 'Concertos' || genre === 'Piano & Orchestra') {
    mult = title.includes('concerto') ? 1.8 : 1.3;
  } else if (genre === 'Ballades' || genre === 'Scherzos' || genre === 'Ballades, Scherzos & Fantasias') {
    mult = 1.1;
  } else if (genre === 'Preludes & Fugues' || genre === 'Inventions & Sinfonias') {
    mult = 1.1; // Polyphonic voice independence
  } else if (genre === 'Sonatas' || genre === 'Sonatas & Sonatinas') {
    // Individual movement vs. full multi-movement sonata (Scarlatti sonatas are single-movement)
    if (piece.composer === 'Scarlatti' || /—\s*(i|ii|iii|iv)\./i.test(piece.title || '') || /mvt/i.test(title)) {
      mult = 0.65;
    } else if (title.includes('sonatina') || title.includes('sonatine')) {
      mult = 0.8;
    } else {
      mult = 1.5;
    }
  } else if (genre === 'Preludes') {
    mult = 0.65;
  } else if (['Nocturnes', 'Waltzes', 'Mazurkas', 'Impromptus', 'Polonaises', 'Waltzes & Dances'].includes(genre)) {
    mult = 0.85;
  }

  return Math.max(4, Math.round(base * mult));
}
