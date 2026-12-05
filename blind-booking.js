import {randomInt} from 'node:crypto';

// Group clues by what they tell the viewer. TMDB order breaks ties within a group.
const keywordGroups = {
  style:['satire','black comedy|dark comedy','slice of life','slow burn','surrealism|surreal','absurdism|absurdist',
    'mockumentary','found footage','musical','anthology','nonlinear storytelling','social commentary','experimental film'],
  theme:['friendship|female friendship|male friendship|unlikely friendship','family|family relationships|family dynamics',
    'marriage|husband wife relationship|husband-wife relationship','coming of age','single parenthood|single father|single mother|single parent',
    'grief|bereavement|loss','widowhood|widow|widower','healing|healing process','beauty standards','bullying|hazing','jealousy','obsession','betrayal','redemption',
    'identity|self discovery|self-discovery','loneliness','belonging','ambition','rivalry','forgiveness','class conflict|class divide|social class',
    'power struggle','corruption','survival','heist','investigation','conspiracy','undercover','courtroom','road trip','space travel',
    'time travel','immigration','culture clash','first love','forbidden love','loss of innocence','social isolation','deception','moral dilemma',
    'addiction','parenthood','growing old|aging','workplace conflict','environmentalism','justice','revenge','resilience','sibling rivalry'],
  source:['based on novel or book|based on a novel|based on novel|based on a book|based on book',
    'fairy tale|based on fairy tale|based on a fairy tale|fairytale','based on a true story|based on true story|true story',
    'based on a play|based on play','based on a short story|based on short story','based on a comic|based on comic|based on a graphic novel',
    'based on a memoir|based on memoir','folklore|based on folklore','mythology|based on mythology'],
  subgenre:['body horror','psychological horror','psychological thriller','folk horror','gothic horror','supernatural horror','teen horror',
    'political thriller','crime thriller','legal drama','family drama','romantic comedy','coming-of-age drama',
    'whodunit|whodunnit','dystopia','film noir','neo-noir','monster movie','ghost story','disaster movie','spaghetti western',
    'space opera','cyberpunk','post-apocalyptic|post apocalyptic','murder mystery','period drama','sports drama'],
  era:['medieval period|medieval','victorian era','cold war','world war i|world war 1','world war ii|world war 2'],
  mood:['poetic','thoughtful','melancholy|melancholic','foreboding','exuberant|euphoric','forceful','sincere|heartfelt','bittersweet',
    'hopeful','tense|suspenseful','dreamlike','unsettling|distressing','nostalgic','playful','anxious','bleak','gentle','ominous','intimate',
    'whimsical','uplifting','meditative','claustrophobic','atmospheric'],
  setting:['small town','rural life','school life','summer camp','suburbia','wilderness','island','outer space','winter','holiday season'],
  format:['independent film|indie film|indie','animation','black and white|black-and-white']
};
const keywordRules = new Map();
for (const [group,entries] of Object.entries(keywordGroups)) {
  for (const entry of entries) {
    const [label,...aliases] = entry.split('|');
    for (const name of [label,...aliases]) keywordRules.set(name,{group,label});
  }
}

function bookingKeywords(words) {
  const candidates = new Map();
  for (const raw of words) {
    const word = raw.trim().toLowerCase().replace(/\s+/g,' ');
    const rule = keywordRules.get(word) ?? (/^(?:18|19|20)\d0s$/.test(word) ? {group:'era',label:word} : null);
    if (rule && !candidates.has(rule.label)) candidates.set(rule.label,rule);
  }
  const available = [...candidates.values()];
  const selected = [];
  for (const group of Object.keys(keywordGroups)) {
    const clue = available.find(candidate => candidate.group === group);
    if (clue) selected.push(clue);
    if (selected.length === 5) return selected.map(item => item.label);
  }
  // Fill remaining slots with known clues, skipping closely related wording in the same group.
  for (const clue of available) {
    const terms = clue.label.split(/[\s-]+/).filter(word => word.length > 3);
    const overlaps = selected.some(item => item.label === clue.label ||
      (item.group === clue.group && item.label.split(/[\s-]+/).some(word => terms.includes(word))));
    if (!overlaps) selected.push(clue);
    if (selected.length === 5) break;
  }
  return selected.map(item => item.label);
}

const languageNames = new Intl.DisplayNames(['en'],{type:'language',fallback:'none'});
export async function createBookings(movies, visible, lookup) {
  const shuffled = [...movies];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [shuffled[i],shuffled[j]] = [shuffled[j],shuffled[i]];
  }
  const bookings = [];
  const needsMetadata = lookup && (visible.certification || visible.keywords || visible.language || visible.score);
  for (let i = 0; i < shuffled.length; i += 8) {
    const batch = await Promise.all(shuffled.slice(i,i + 8).map(async (movie,offset) => {
      const metadata = needsMetadata && !movie.custom ? await lookup(movie).catch(() => ({})) : {};
      const index = i + offset;
      const code = index < 26 ? String.fromCharCode(65 + index) : String(index + 1);
      const alias = `Booking ${code}`;
      const runtime = Number(movie.runtime);
      const lower = Math.floor(runtime / 30) * 30;
      const score = Number(metadata.score ?? movie.tmdbScore);
      const year = Number(movie.year);
      const decade = Math.floor(year / 10) * 10;
      const languageCode = metadata.language || movie.originalLanguage || '';
      const language = /^[a-z]{2,3}(?:-[a-z]{2,8})?$/i.test(languageCode) && languageCode !== 'xx' && languageCode !== 'und'
        ? languageNames.of(languageCode) : null;
      const keywords = visible.keywords ? bookingKeywords(metadata.keywords ?? []) : [];
      const clues = movie.custom ? ['Mystery pick'] : [visible.genre && movie.genres?.slice(0,2).join(' / '),
        visible.runtime && runtime > 0 && `${lower}–${lower + 29} min${movie.mediaType === 'tv' ? '/ep' : ''}`,
        visible.score && score > 0 && score <= 10 && `TMDB ${(Math.round(score * 2) / 2).toFixed(1)}/10`,
        visible.language && language,visible.decade && year >= 1800 && `${decade}s`,
        visible.certification && metadata.certification && `US ${metadata.certification}`,
        keywords.join(', ')].filter(Boolean);
      return {id:movie.id, alias, title:[code,...clues].join(' | '), clue:clues.join(' · ')};
    }));
    bookings.push(...batch);
  }
  return bookings;
}

export function blindOverlay({phase,requests,polls,winner,winners,wheel}) {
  const aliases = new Map((polls[0]?.blindOptions ?? []).map(option => [String(option.id),option]));
  const option = id => aliases.get(String(id));
  const aliasId = id => option(id)?.alias;
  const ids = values => values?.map(aliasId).filter(Boolean) ?? [];
  const anonymous = movie => ({id:aliasId(movie.id),title:aliasId(movie.id) ?? 'Booking',clue:option(movie.id)?.clue});
  const results = summary => ({...summary,
    options:summary.options.map(({votes,rankScore,eliminatedRound,...movie}) => ({...anonymous(movie),votes,rankScore,eliminatedRound})),
    advanced:ids(summary.advanced),leaders:ids(summary.leaders),
    tallies:summary.tallies?.map(tally => ({number:tally.number,eliminated:ids(tally.eliminated),
      options:tally.options.map(row => ({id:aliasId(row.id),votes:row.votes})).filter(row => row.id)})) ?? []});
  const lastEliminated = wheel && [...aliases.values()].find(booking => booking.id === wheel.lastEliminatedId);
  const counted = polls.filter(poll => poll.results);
  let blindReveal;
  if (phase === 'complete' && winners?.length && counted.length) {
    const seen = new Set(winners.map(movie => String(movie.id)));
    const entries = [];
    for (const poll of counted.toReversed()) {
      const order = [...poll.results.options].sort((a,b) => (b.rankScore ?? b.votes) - (a.rankScore ?? a.votes));
      for (const movie of order) {
        const id = String(movie.id);
        if (seen.has(id) || !aliases.has(id)) continue;
        seen.add(id);
        entries.push({title:movie.title,year:movie.year,poster:movie.poster,alias:aliasId(id)});
      }
    }
    const last = counted.at(-1);
    blindReveal = {entries:entries.reverse(),startedAt:wheel?.advanceAt ?? last.closedAt ?? last.endTime * 1000,byWheel:wheel?.winnerId != null};
  }
  return {requests:[],choices:[],includeConductorsChoice:false,
    blindCounts:{submitted:requests.length,approved:requests.filter(row => row.status === 'approved').length},
    winner:phase === 'complete' ? winner : null,winners:phase === 'complete' ? winners : [],
    ...(blindReveal ? {blindReveal} : {}),
    polls:polls.map(poll => ({id:poll.id,title:poll.title,endTime:poll.endTime,type:poll.type,closedAt:poll.closedAt,demoWheel:poll.demoWheel,headToHead:poll.headToHead,
      ids:ids(poll.ids),movies:poll.movies?.map(anonymous),...(poll.results ? {results:results(poll.results)} : {})})),
    wheel:wheel && {mode:wheel.mode,unit:wheel.unit,startTurn:wheel.startTurn,startedAt:wheel.startedAt,endAt:wheel.endAt,advanceAt:wheel.advanceAt,
      winnerId:aliasId(wheel.winnerId),targetId:aliasId(wheel.targetId),lastEliminated:lastEliminated?.alias,
      entries:wheel.entries.map(movie => ({...anonymous(movie),votes:movie.votes,colorIndex:movie.colorIndex}))}};
}
