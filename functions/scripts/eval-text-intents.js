#!/usr/bin/env node
/**
 * Scores the AI reader (lib/claude.js, parseWithClaude) on made-up texts, against the live model.
 * Run it by hand before and after changing that prompt. Not part of the tests or CI: it costs a few cents.
 *
 *   ANTHROPIC_API_KEY=... node scripts/eval-text-intents.js [runs per text, default 3] [dev]
 *
 * "dev" runs only the DEV texts.
 *
 * A start also has to give the right route and stop, and an end the right stop, because the dispatcher
 * can't save the ride without them. Never add real texts here: the repo is public.
 * DEV texts may be looked at while changing the prompt. Don't tune the prompt to HELD_OUT ones, and don't
 * use any of these sentences as an example in the prompt: one that is there is left out of the score.
 */
const fs = require('fs');
const path = require('path');

// [intent, text, route, stop]. A stop is a pattern; null means it must come back empty; left out means not checked.
const DEV = [
  ['OTHER', '506 driver kicked everyone off'],
  ['OTHER', 'the 504 is so packed right now'],
  ['OTHER', 'bus is stuck in traffic at Bathurst'],
  ['OTHER', 'we\'ve been stopped at Queen for 10 minutes'],
  ['OTHER', '510 just short turned at King'],
  ['OTHER', 'this driver is amazing'],
  ['OTHER', 'still on the 29, moving slow'],
  ['OTHER', 'almost at Union'],
  ['OTHER', 'waiting for the 501 at Spadina'],
  ['OTHER', 'the 7 never showed up at Dupont'],
  ['OTHER', 'ok thanks'],
  ['OTHER', 'my stop is next'],
  ['OTHER', 'train is holding at Bloor'],
  ['OTHER', 'getting off soon'],
  ['OTHER', 'missed the 505 at Dundas'],
  ['OTHER', 'stop is closed'],
  ['OTHER', 'end of the line soon'],
  ['END_TRIP', 'got off at Union', null, /^union/i],
  ['END_TRIP', 'just hopped off at Dundas West', null, /^dundas west/i],
  ['END_TRIP', 'I\'m here, Kipling station', null, /^kipling/i],
  ['END_TRIP', 'driver kicked everyone off at Broadview so I\'m walking', null, /^broadview/i],
  ['END_TRIP', 'arrived at Finch', null, /^finch/i],
  ['END_TRIP', 'off at College', null, /^college/i],
  ['END_TRIP', 'transferring at Bay, got off the 2', null, /^bay/i],
  ['DISCARD_TRIP', 'delete that ride, I never got on'],
  ['DISCARD_TRIP', 'oops cancel that one'],
  ['INCOMPLETE_TRIP', 'I forgot to end my last ride'],
  ['INCOMPLETE_TRIP', 'forgot to tell you when I got off'],
  ['START_TRIP', 'hopped on the 506 at Main Street heading west', /^506$/, /^main st/i],
  ['START_TRIP', 'Getting on the 29 at Dufferin station', /^29$/, /^dufferin/i],
  ['START_TRIP', 'on the Lakeshore West train from Exhibition', /^lakeshore west/i, /^exhibition/i],
  ['START_TRIP', 'Stouffville line from Union going east', /^stouffville/i, /^union/i],
  ['START_TRIP', 'just caught line 2 eastbound at Ossington', /^(line )?2$/i, /^ossington/i],
  ['START_TRIP', 'switching to the 501 at Queen', /^501$/, /^queen/i],
  ['START_TRIP', 'bus 7109 on the 47 from Lansdowne', /^47$/, /^lansdowne/i],
  ['START_TRIP', 'Packed 504 from King', /^504$/, /^king$/i],
  ['START_TRIP', 'took the 63 from Ossington station north', /^63$/, /^ossington/i],
  ['QUERY', 'whats my longest ride'],
  ['QUERY', 'did I ride yesterday'],
  ['QUERY', 'number of streetcar trips this year'],
  // Comments about the ride, the vehicle or the wait.
  ['OTHER', 'operator just told us to get off at Jarvis lol'],
  ['OTHER', 'the 38R broke down at Masonic'],
  ['OTHER', 'two more stops til Fruitvale'],
  ['OTHER', 'gonna hop off at Commercial-Broadway'],
  ['OTHER', 'were pulling into Jamaica now'],
  ['OTHER', 'Q train going express after Canal apparently'],
  ['OTHER', 'standin at Yonge and Eglinton waitin on the 34'],
  ['OTHER', 'where is this 99 B-Line, been at Main St 20 min smh'],
  ['OTHER', 'everyone got off at Lionel-Groulx, so quiet now'],
  ['OTHER', 'guy beside me fell asleep and missed Coxwell'],
  ['OTHER', '22 was detouring around Clark so annoying'],
  ['OTHER', 'forgot my umbrella on the 86'],
  ['OTHER', 'they cancelled the 7:15 to Oshawa'],
  ['OTHER', 'the trip is taking forever'],
  ['OTHER', 'next bus in 12 minutes at Warden'],
  ['OTHER', 'stop requested but he drove right past it'],
  ['OTHER', 'the train terminated early at Davisville'],
  ['OTHER', 'about to get to Metrotown'],
  ['OTHER', 'Green line smells awful today'],
  ['OTHER', 'good morning!'],
  ['OTHER', 'stop was moved across the street'],
  ['OTHER', 'end station is being renovated'],
  // Finished rides.
  ['END_TRIP', 'got out at Embarcadero', null, /^embarcadero/i],
  ['END_TRIP', 'hoped off at Pape stn', null, /^pape/i],
  ['END_TRIP', 'made it to Fullerton', null, /^fullerton/i],
  ['END_TRIP', 'im off', null, null],
  ['END_TRIP', 'we got off at Waterfront station finally', null, /^waterfront/i],
  ['END_TRIP', 'exited at Berri-UQAM', null, /^berri/i],
  ['END_TRIP', 'here at Kennedy', null, /^kennedy/i],
  ['END_TRIP', 'bus died so i got off at Keele and walked', null, /^keele/i],
  ['END_TRIP', 'got off a stop early at Harrison', null, /^harrison/i],
  ['END_TRIP', 'finished my ride at Tunneys Pasture', null, /^tunney/i],
  ['END_TRIP', 'just got off', null, null],
  ['END_TRIP', 'Arrived Grand Central', null, /^grand central/i],
  ['END_TRIP', 'left the 72 at Pape and Danforth', null, /^pape/i],
  ['END_TRIP', 'end my ride at Broadway-City Hall please, it was packed', null, /^broadway/i],
  ['END_TRIP', 'END Rideau, was late again', null, /^rideau/i],
  ['END_TRIP', 'end im at Sheppard-Yonge', null, /^sheppard/i],
  // Starts.
  ['START_TRIP', 'jumped on the 14 at Mission and 24th', /^14$/, /mission/i],
  ['START_TRIP', 'boarding the N at Judah and 9th headed inbound', /^N$/i, /judah/i],
  ['START_TRIP', 'Just got on 99 b line at Commercial westbound', /^99/, /^commercial/i],
  ['START_TRIP', 'red line from Howard', /^red/i, /^howard/i],
  ['START_TRIP', 'caugt the 66 at Harvard sq outbound', /^66$/, /^harvard/i],
  ['START_TRIP', 'ok im on the M15 from Houston St', /^M15/i, /^houston/i],
  ['START_TRIP', 'finally on the 39 at Finch station, waited 25 min', /^39$/, /^finch/i],
  ['START_TRIP', '95 from Hurdman', /^95$/, /^hurdman/i],
  ['START_TRIP', 'riding the 24 from Sherbrooke and Peel, super crowded', /^24$/, /sherbrooke/i],
  ['START_TRIP', 'starting at Burrard on the Expo Line to King George', /^expo/i, /^burrard/i],
  ['START_TRIP', 'got off the 1 and now on the 2 at St George going west', /^(line )?2$/i, /^st\.? george/i],
  ['START_TRIP', 'hopping on the G at Court Sq', /^G( train| line)?$/i, /^court sq/i],
  ['START_TRIP', 'grabbed the 300 at Airport Terminal 1 eb', /^300$/, /terminal 1/i],
  ['START_TRIP', 'transferred to the 52 at Lawrence West', /^52$/, /^lawrence west/i],
  ['START_TRIP', 'taking the blue line from Logan Square in to work', /^blue/i, /^logan sq/i],
  ['START_TRIP', 'on a 5 at Atlantic Ave', /^5$/, /^atlantic/i],
  // Undo, and forgotten ends.
  ['DISCARD_TRIP', 'scrap this trip please'],
  ['DISCARD_TRIP', 'nvm didnt get on, remove it'],
  ['DISCARD_TRIP', 'that was a mistake, delete my ride'],
  ['INCOMPLETE_TRIP', 'forgot to log where i got off earlier'],
  ['INCOMPLETE_TRIP', 'never ended my trip this morning, sorry'],
  ['INCOMPLETE_TRIP', 'i didnt end the last one and dont remember the stop'],
  // Questions.
  ['QUERY', 'how many times have I been on the 38'],
  ['QUERY', 'show me my trips from last tuesday'],
  ['QUERY', 'what stop do i use most'],
  ['QUERY', 'total rides on BART so far'],
  ['QUERY', 'when did i last take the Orange Line'],
  ['OTHER', 'C train skipped 50th street, unreal'],
  ['OTHER', 'we should be at Lougheed in five'],
  ['OTHER', 'nearly missed my connection at Jane lol'],
  ['OTHER', 'left my gloves on the 41'],
  ['OTHER', 'theyre making us all switch trains at Jackson'],
  ['OTHER', 'no 25 in sight at Don Mills stn'],
  ['OTHER', 'some dude got off at Ashby without his bike'],
  ['OTHER', 'bus driver is waiting for someone at Islington'],
  ['OTHER', 'pulling in to South Station shortly'],
  ['OTHER', 'the 49 is rerouted off Van Ness today'],
  ['OTHER', 'i get off in 3 stops'],
  ['OTHER', 'trains are single tracking past Dupont Circle'],
  ['OTHER', 'lost my seat at Bayview ugh'],
  ['OTHER', 'hope this thing gets to Lansing before 9'],
  ['OTHER', 'platform at Snowdon is freezing'],
  ['OTHER', 'end of the month pass is so expensive'],
  ['OTHER', 'stop announcements are broken again'],
  ['OTHER', 'haha nice'],
  ['OTHER', 'the 19 got cut short at Gerrard'],
  ['OTHER', 'will be at Rosedale in a sec'],
  ['END_TRIP', 'hopped off the 9 at Cambie', null, /^cambie/i],
  ['END_TRIP', 'i am at Lansdowne stn now, done', null, /^lansdowne/i],
  ['END_TRIP', 'left the train at Civic Center', null, /^civic center/i],
  ['END_TRIP', 'here! St Laurent', null, /^st\.? laurent/i],
  ['END_TRIP', 'got of at Belmont', null, /^belmont/i],
  ['END_TRIP', 'reached Downsview Park', null, /^downsview/i],
  ['END_TRIP', 'Off the bus at Granville and 41st', null, /granville/i],
  ['END_TRIP', 'thats me done, Mont-Royal', null, /^mont/i],
  ['END_TRIP', 'gave up and got off at Dufferin, traffic is insane', null, /^dufferin/i],
  ['END_TRIP', 'we have arrived at Porter', null, /^porter/i],
  ['END_TRIP', 'got kicked off at Long Branch', null, /^long branch/i],
  ['END_TRIP', 'I have gotten off', null, null],
  ['END_TRIP', 'ride over, Coxwell', null, /^coxwell/i],
  ['END_TRIP', 'here at 16th St Mission', null, /^16th/i],
  ['END_TRIP', 'END Main Street, finally', null, /^main st/i],
  ['END_TRIP', 'stop i got off at Bessarion', null, /^bessarion/i],
  ['START_TRIP', 'hoping on the 16 at McCowan', /^16$/, /^mccowan/i],
  ['START_TRIP', 'made it onto the 72R at San Pablo and Ashby', /^72R$/i, /san pablo/i],
  ['START_TRIP', 'on the 35 jane from Pioneer Village', /^35/, /^pioneer/i],
  ['START_TRIP', 'got on the D at Yankee Stadium downtown bound', /^D$/i, /yankee stadium|161/i],
  ['START_TRIP', 'the 20 finally came, boarding at Victoria Drive', /^20$/, /^victoria/i],
  ['START_TRIP', 'line 4 from Don Mills', /^(line )?4$/i, /^don mills/i],
  ['START_TRIP', 'left work, on the 7 at Bathurst station', /^7$/, /^bathurst/i],
  ['START_TRIP', 'swapping to the 85 at Sheppard', /^85$/, /^sheppard/i],
  ['START_TRIP', 'jus got on the orange line at Ruggles nb', /^orange/i, /^ruggles/i],
  ['START_TRIP', 'caught the 6 from Bloor, standing room only', /^6$/, /^bloor/i],
  ['START_TRIP', '165 Cote-des-Neiges at Guy-Concordia, heading north', /^165/, /guy/i],
  ['START_TRIP', 'Now riding the 61C from Murray', /^61C$/i, /^murray/i],
  ['START_TRIP', 'back on the 54 at Lawrence East', /^54$/, /^lawrence east/i],
  ['START_TRIP', 'boarded Barrie train at Downsview Park', /^barrie/i, /^downsview/i],
  ['DISCARD_TRIP', 'get rid of this ride, wrong bus'],
  ['DISCARD_TRIP', 'cancel my trip'],
  ['DISCARD_TRIP', 'ignore that last trip i logged, didnt happen'],
  ['INCOMPLETE_TRIP', 'totally forgot to end my ride last night'],
  ['INCOMPLETE_TRIP', 'whoops never told you i got off'],
  ['INCOMPLETE_TRIP', 'got off ages ago and forgot to text'],
  ['QUERY', 'my most visited station'],
  ['QUERY', 'did i take the 512 in march'],
  ['QUERY', 'average length of my rides'],
  ['QUERY', 'how long was my trip this morning'],
];

const HELD_OUT = [
  ['OTHER', 'coming up on Forest Hills'],
  ['OTHER', 'the 80 blew past Lake and Ashland without stopping'],
  ['OTHER', 'cops are on the train at Wellesley'],
  ['OTHER', 'ill be getting out at Museum'],
  ['OTHER', '3 stops left'],
  ['OTHER', 'half the bus emptied at Scarborough Town'],
  ['OTHER', 'on my way to catch the 97 at Steeles'],
  ['OTHER', 'the 60 is always late at Girouard'],
  ['OTHER', 'they held us at Roosevelt for ages'],
  ['OTHER', 'F train is running on the A line tonight'],
  ['OTHER', 'left my phone on the train omg'],
  ['OTHER', 'my transfer at Spadina is going to be tight'],
  ['OTHER', 'nearly there'],
  ['OTHER', 'stop is so far from the corner'],
  ['OTHER', 'end doors wont open'],
  ['OTHER', 'sorry wrong number'],
  ['END_TRIP', 'stepped off at Snowdon', null, /^snowdon/i],
  ['END_TRIP', 'now at Bloor-Yonge, out of the train', null, /^bloor/i],
  ['END_TRIP', 'I got of the bus at Kingsway', null, /^kingsway/i],
  ['END_TRIP', 'finally arrived, Jamaica Center', null, /^jamaica/i],
  ['END_TRIP', 'here at Sherbourne', null, /^sherbourne/i],
  ['END_TRIP', 'train went out of service at Wilson so i got off', null, /^wilson/i],
  ['END_TRIP', 'made it to Powell st', null, /^powell/i],
  ['END_TRIP', 'got dropped off at Islington', null, /^islington/i],
  ['END_TRIP', 'ok off now', null, null],
  ['END_TRIP', 'jumped off at Clark and Belmont', null, /^clark/i],
  ['END_TRIP', 'trip done, got out at Bayfront', null, /^bayfront/i],
  ['END_TRIP', 'END St Patrick, crowded the whole way', null, /^st\.? patrick/i],
  ['END_TRIP', 'finished at Rosemont', null, /^rosemont/i],
  ['START_TRIP', 'im on the 12 at Marpole going nb', /^12$/, /^marpole/i],
  ['START_TRIP', 'got the 8 from Hyde Park', /^8$/, /^hyde park/i],
  ['START_TRIP', 'hopd on the 32 at Eglinton West', /^32$/, /^eglinton west/i],
  ['START_TRIP', 'Kitchener train from Bramalea', /^kitchener/i, /^bramalea/i],
  ['START_TRIP', 'boarding 101 at Downsview, it is freezing out', /^101$/, /^downsview/i],
  ['START_TRIP', 'E train from Jamaica Center, got a seat', /^E/i, /^jamaica/i],
  ['START_TRIP', 'just switched to the 25 at Bloor', /^25$/, /^bloor/i],
  ['START_TRIP', 'after missing two I got on the 77 at Halsted', /^77$/, /^halsted/i],
  ['START_TRIP', 'getting on silver line at World Trade Center inbound', /^silver/i, /^world trade/i],
  ['START_TRIP', 'on the 1 from Wellesley sb', /^(line )?1$/i, /^wellesley/i],
  ['START_TRIP', 'hop on 7 at Main and Hastings', /^7$/, /^main/i],
  ['DISCARD_TRIP', 'please delete this one'],
  ['DISCARD_TRIP', 'undo that, i got on the wrong train'],
  ['INCOMPLETE_TRIP', 'forgot to close out my trip yesterday'],
  ['INCOMPLETE_TRIP', 'ugh i never logged getting off'],
  ['QUERY', 'my top 5 routes'],
  ['QUERY', 'have i ever been to Kipling'],
  ['QUERY', 'longest streak of riding days'],
];

const AT_ONCE = 8;
const plain = (words) => words.toLowerCase().replace(/’/g, '\'').replace(/\s+/g, ' ').trim();

function fits(value, want) {
  if (want === undefined) return true;
  return want === null ? !value : want.test(value || '');
}

/** What is wrong with one answer, or null when it is right. */
function problem([intent, , route, stop], answer) {
  if (!answer) return 'no answer';
  if (answer.intent !== intent) return answer.intent + (answer.stop_name ? ` (${answer.stop_name})` : '');
  if (intent === 'START_TRIP' && !fits(answer.route, route)) return `route ${answer.route}`;
  if (['START_TRIP', 'END_TRIP'].includes(intent) && !fits(answer.stop_name || answer.stop_id, stop)) {
    return `stop ${answer.stop_name || answer.stop_id}`;
  }
  return null;
}

async function main() {
  const runs = Number(process.argv[2]) || 3;
  const { parseWithClaude } = require('../lib/claude');
  const source = plain(fs.readFileSync(path.join(__dirname, '../lib/claude.js'), 'utf8'));
  const print = console.log;
  console.log = console.info = () => {}; // the app's own logging

  for (const [name, texts] of [['DEV', DEV], ['HELD OUT', HELD_OUT]]) {
    if (process.argv[3] === 'dev' && texts !== DEV) continue;
    const used = texts.filter(([, body]) => !source.includes(`"${plain(body)}"`));
    texts.filter((t) => !used.includes(t)).forEach(([, body]) => print(`left out, it is in the prompt: ${body}`));
    const jobs = used.flatMap((t) => Array.from({ length: runs }, () => t));
    const answers = new Array(jobs.length);
    let next = 0;
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (next < jobs.length) {
        const at = next++;
        answers[at] = problem(jobs[at], await parseWithClaude(jobs[at][1]));
      }
    }));

    const score = {};
    print(`\n${name}`);
    used.forEach((t, n) => {
      const wrong = answers.slice(n * runs, (n + 1) * runs).filter(Boolean);
      const line = score[t[0]] = score[t[0]] || { right: 0, of: 0 };
      line.right += runs - wrong.length;
      line.of += runs;
      if (wrong.length) print(`  MISS ${wrong.length}/${runs}  ${t[0]}  ${t[1]}  =>  ${wrong.join(' / ')}`);
    });
    Object.entries(score).forEach(([intent, { right, of }]) => print(`  ${intent.padEnd(16)}${right}/${of}`));
    print(`  ${'all'.padEnd(16)}${answers.filter((a) => !a).length}/${jobs.length}`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
