const examples = new Map<string, [string[], string]>([
  ['grand-blue-s3', [['Comedy', 'Slice of Life'], 'Iori moves into a seaside dive shop for his first taste of university life. The local diving club has some unexpected ideas about how to welcome him.']],
  ['world-is-dancing', [['Drama', 'Historical'], 'A young performer watches his father captivate a crowd. He sets out to discover what turns a series of movements into a dance.']],
  ['liar-game', [['Psychological', 'Thriller'], 'Nao receives a box of money and a deadline to steal just as much from a stranger. To escape the game, she asks a master swindler for help.']],
  ['kimi-ga-shinu-made-koi-wo-shitai', [['Drama', 'Fantasy', 'Romance'], 'At a school that trains children for war, Sheena longs for a quiet life. Then she meets a girl who seems unafraid of death.']],
  ['sora-wa-akai-kawa-no-hotori', [['Adventure', 'Drama', 'Romance'], 'A hand reaches through a puddle and pulls Yuri into an ancient kingdom. Her only way home may lie with a prince caught in a struggle for the throne.']],
  ['yoroi-shin-den-samurai-troopers', [['Action', 'Fantasy'], 'A breach between two worlds brings an army to the city. Five warriors must learn what their armor can do before the next attack.']],
  ['youjo-senki-s2', [['Action', 'Fantasy'], 'Tanya wants a safe posting far behind the front lines. Every victory seems to send her battalion into greater danger.']],
  ['clevatess-s2', [['Action', 'Fantasy'], 'A demon lord spares one human infant after destroying a kingdom. Raising the child challenges everything he believes about humanity.']],
  ['lv999-no-murabito', [['Adventure', 'Fantasy'], 'Villagers are meant to stay out of the heroes’ battles. One villager has quietly reached a level few heroes could ever hope to match.']],
  ['bungou-stray-dogs-wan-s2', [['Comedy', 'Supernatural'], 'The detectives and their rivals take a break from solving supernatural crimes. Even a simple errand turns into a competition.']],
  ['bang-dream-yumemita', [['Music', 'Slice of Life'], 'A group of musicians share a dream of playing together on stage. Their first rehearsals show how much they still have to learn about one another.']],
  ['reiwa-no-dara-san', [['Comedy', 'Supernatural'], 'Two siblings enter the territory of a feared mountain spirit. Their curiosity turns a terrifying encounter into the start of an unlikely friendship.']],
  ['tensei-shitara-slime-datta-ken-s4', [['Adventure', 'Comedy', 'Fantasy'], 'Reborn as a slime, Rimuru builds a place where monsters can live together. As the town grows, its neighbors start paying closer attention.']],
  ['nige-jouzu-no-wakagimi-s2', [['Action', 'Adventure', 'Comedy'], 'Tokiyuki loses his home when a rebellion topples his family. His greatest talent may be the one skill no warrior is supposed to boast about. He knows how to run.']],
  ['hell-mode-s2', [['Adventure', 'Fantasy'], 'A gamer chooses the hardest setting and wakes up inside a new world. Every skill he learns as a summoner takes years of practice.']],
  ['black-torch', [['Action', 'Supernatural'], 'Jiro can talk to animals, but he has never met a cat quite like Rago. Rescuing it draws him into a hidden war between humans and spirits.']],
  ['yomi-no-tsugai', [['Action', 'Mystery', 'Supernatural'], 'Yuru hunts in the mountains above an isolated village. A sudden raid forces him to question what he knows about his twin sister.']],
  ['honzuki-no-gekokujou-s4', [['Fantasy', 'Slice of Life'], 'A book lover wakes up in a world where a single volume costs a fortune. She starts making paper and finds allies who share her dream of a library.']],
  ['mushoku-tensei-s3', [['Adventure', 'Drama', 'Fantasy'], 'Rudeus gets a second chance at life in a world of magic. A message from an old friend puts his plans for a quiet future on hold.']],
  ['one-piece', [['Action', 'Adventure', 'Comedy'], 'Luffy sets sail in search of a legendary treasure. Along the way he builds a crew of unlikely companions, each with a dream of their own.']],
  ['digimon-beatbreak', [['Action', 'Sci-Fi'], 'A strange creature appears inside a device that turns human emotions into energy. A boy and his new partner investigate what happens when that energy runs wild.']]
]);

export function previewSynopsis(slug: string) {
  const example = examples.get(slug);
  return example ? { genres: example[0], description: example[1] } : undefined;
}
