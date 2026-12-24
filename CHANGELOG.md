# Changelog

All notable changes to this project will be documented in this file.

See [CHANGELOG_ARCHIVE.md](CHANGELOG_ARCHIVE.md) for earlier history.

**See also:** [Intelligence notes](docs/INTELLIGENCE.md) · [Transfer Engine notes](docs/TRANSFER_ENGINE.md) · [Network Engine notes](docs/NETWORK_ENGINE.md)

## [Unreleased]

### Website

- **A welcome screen for new people**: after joining with an invite code, you choose how to add your rides: import them, connect your phone to text them, or look around first. An empty dashboard and an Annual Pass with no rides link to it too.
- **The import page matches the homepage**: pick your card from two picture cards, or tell us which one you have if it isn't there yet. Your browser's Back button now goes back a step instead of leaving.
- **See your import on a map before you add it**: the review shows how many rides are new and which stops they cover, then turns into your result without changing screens.
- **Connect your phone on its own page**: "Text your rides" on the welcome screen now walks you through it, instead of opening Settings on the dashboard.
- **You pick your own emoji link, in three short steps**: choose three emojis, see your link and whether it's free, then confirm. Your page opens for anyone with the link as soon as you save it, and Settings shows the link only while your page is on. New accounts were given a random one that couldn't be changed and didn't work.
- **Your public page has your name on it**: choosing your emoji link now asks for your first name if you haven't given one. New people's pages were titled "Traveler's TransitStats".
- **Your first name shows up everywhere, even if it matches the start of your email**: Settings said "Not set" and the Annual Pass left it out.
- **An emoji link can't be replaced by saving another one in a second tab**, and if someone takes yours at the same moment, it now says so.
- **The homepage fits a phone better**: each section is about one screen tall, so you see the words and the picture together.
- **On phones, the homepage shows both ways to start a ride**: a photo of the stop sign, and a typed text.
- **The homepage's pictures come to life**: the numbers at the top count up as the routes draw, and the Annual Pass cards play their scenes when you point at one or scroll to them on a phone.
- **"Ask it anything" on the homepage shows more of what you can ask**, and has its own background so it stands apart from the map above it.
- **On iPhones the map fills the whole screen**, behind the clock and Safari's toolbar, instead of stopping at a white bar on each end.
- **The stats card fits on smaller iPhones**: its bottom edge was cut off while Safari's bars were showing. Its corners all match now too.
- **The Profile button appears as soon as your page is on**, and goes away when you turn it off, without reloading.
- **"Share your map" and "Show my page" take you to picking a link** when you don't have one yet, instead of leaving you in Settings.
- **Long emoji links fit on Annual Pass pictures**: they ran into the words "Annual Pass".
- **The Annual Pass handles a year with gaps**: a season before your first ride, or one you took off, now says so instead of "No rides in shorts weather".
- **Import in Settings opens the import page** instead of an older, cramped copy of the same steps.
- **"See your map" shows your rides right after an import**: it could still say 0 rides for a moment.
- **Settings fill in properly on a brand-new account**: loading the profile stopped partway when you hadn't picked an emoji link yet.
- **The Annual Pass works for a year that came from a PRESTO file**: those files have no routes or ride times, so it now ranks your top stops and leaves out what it can't know, instead of saying "0 routes" and "less than an hour on board".
- **VIA and Amtrak rides can stay open for up to 7 days**, so you can text the end of a long or late train. After 6 hours the end used to be refused and the ride saved without an exit. VIA Rail is now a known agency too. Everything else still closes after 6 hours.
- **Your first text no longer fails for not naming an agency**: it uses the agency on your imported rides, or asks which one and then starts the ride. Texts from an account with no settings saved yet also get a reply now, instead of none.
- **Settings tidied up on phones**: the gaps and the Share button that ran off the edge are gone, "identity" is now just "emoji link", and there's no password row if you never set one.
- **Clearer messages when something's off**: a file that isn't from PRESTO says what to choose instead, in red and always on screen, and logging in says you need an invite code if you're new.
- **Invite codes are easier to type and give less away**: "PASS 26" with a space works, an address that can't get a sign-in link no longer uses up a spot, and the form no longer reveals who already has an account.
- **Only invited riders can publish a shared Annual Pass**: someone with just an email address could have put up their own page.
- **"Do it yourself" is back on the import page**: on the live site the steps for getting your PRESTO file were missing, and the file card covered the AI option. The live site now uses the same style order as local development.
- **Shorter homepage**: the sections take less scrolling, on computers and phones.
- **Clearer message after typing an email to log in**: it no longer says a link was sent and that you need an invite code at the same time.
- **A long first name no longer pushes Change off the edge in Settings.**
- **A ride texted again after DISCARD starts**: it was mistaken for a repeat of the first text and ignored for five minutes.
- **Chatty texts explain how to log a ride**: a text like "im on the bus lol" was taken as a stats question, so new riders were told it's a premium feature.
- **Say where you got off when you forgot to end a ride**: texting a new ride before ending the last one now lets you reply END and a stop. The old ride keeps that stop, and the new one starts. Texting "START 504" with the stop on the next line no longer saves the route as "START 504".
- **Let your AI get your PRESTO file**: copy ready-made instructions for an AI that can use your browser. You still sign in yourself.
- **Log in with your phone or your email in the same field**: an email gets a sign-in link, so people who joined with an invite code can get back in. The invite code link is bigger, so it's no longer easy to miss.
- **The dashboard's Annual Pass button now says your year, with a party popper** that throws a little confetti when you point at it.
- **The Annual Pass fills the whole window on a computer**: the sides take a darker shade of each screen and change with the story, instead of plain grey.
- **You can get 10 sign-in texts a day instead of 5**, and when you run out the message says how long to wait instead of "tomorrow".
- **Log out takes one click** and shows that it's logging out. Before, it quietly waited for a second click and looked broken.
- **A station and its platforms now count as one stop**, so top stops and stop totals are no longer split, and platforms share the station's dot on the map.
- **The Annual Pass tunnel now has ads on its walls**: the train rides past posters of your longest ride, your busiest day and your first ride of the year, then comes out of the tunnel's arch into the lit station as it slows, with no freeze or dark flash between them. The station's board says "Now arriving" until your top routes come up. The train keeps one steady speed, slow enough to read them. A long time stays on one line, so the route under it isn't cut off. The longest ride only counts rides you ended, and skips ones that look like a late END.
- **The Annual Pass story ends on a screen with your share pictures**, each with an icon that shares it, plus Share story link and, if your profile is public, See your profile. Tapping a picture no longer opens it bigger. The progress bars are hidden there. A shared story ends on one blank picture that says "Your stats here", with the profile and Get yours under it. A replay icon at the top right plays it again. Tapping the last card goes straight there, so the separate Share button is gone, and a settings button beside the replay icon slides up a panel with a switch that turns your story link off and on.
- **The Toronto raccoon hides in a different season each time the story plays**: throwing a snowball at the snowman, in a spring bush, raiding a summer picnic, or behind an October pumpkin. Pumpkins now sit only in October, less neatly. New York riders get the bodega cat the same way: warm in the bodega window in winter, stalking a butterfly, napping under a beach umbrella, or diving into a leaf pile. Vancouver riders get a crow: off with the snowman's carrot, up in the cherry blossoms, stealing fries at the beach, or under an umbrella in the fall rain. San Francisco riders get a sea lion: balancing a snowball or a beach ball, napping on the pier, or beside a bowl of chowder in the fog. Montreal riders get a groundhog: eating tulips, at a picnic with bagels, or filling up on apples in September, but never in winter, when it hibernates. Chicago riders get a coyote: howling in the snow, with its pups in May, off with a hot dog, or eyeing a deep-dish pizza.
- **"Rides on transit" sits right under your number on the Annual Pass**, instead of leaving a gap below it.
- **The Annual Pass error message no longer runs into its Try again button.**
- **The Annual Pass shows its Sign in screen right away when you're signed out**, instead of a few seconds of "Checking your sign-in" while the server woke up.
- **Waiting for the Annual Pass is a train ride now**: while your trips load, a train crosses a bridge past windmills, balloons and a lighthouse. Signed out, you see it too, and you can sign in with your phone right there instead of on the homepage. Your story takes a breath before its first words, instead of putting them over the train. Your city's landmark is lit up at night, from the CN Tower to the Empire State Building, spring has flowers, and the beach umbrellas are scattered instead of in a row. Ottawa, Seattle, Denver and Calgary get their own skyline, animal and nickname. In Vancouver, Seattle and San Francisco, winter is rain instead of snow. Mount Rainier and Vancouver's North Shore mountains stand behind the seasons there, San Francisco's summer has the Golden Gate Bridge in rolling fog, and the tunnel mountain in December looks like a real one. Your city's animal goes through all its scenes before repeating one.
- **The Annual Pass train drives into the tunnel opening** and out of sight behind its far edge, instead of being cut off at a dark line or smudge in front of it, and the fall raccoon's pumpkin is orange again. The share pictures are sharp instead of blurry, Safari no longer flashes black between the tunnel and the station, and the track no longer fades in partway along at the start of the seasons, and the end screen's pictures scroll sideways with a mouse too.
- **The Annual Pass seasons say it differently each time it plays**: each season has a few hand-written endings, with the same counts and months.
- **Older California rides now count on the right day and hour**: a trip saved without a time zone uses its agency's local time instead of Toronto's.
- **Reno (RTC Washoe) trips no longer pick up Quebec City stop data**, and Culver CityBus is now a known agency on Los Angeles time.
- **Fixed background updates being lost when many trips changed at once**: the server ran out of memory rebuilding your profile once per trip, and now rebuilds take turns.
- **Invite codes**: a new person can join with an invite code and their email from the sign-in card; each code works for a set number of people, then stops.
- **Monthly texting alert**: every text in and out is counted, and admins get one text when a month's total reaches the alert level (2,000 by default), so the texting bill can't grow unnoticed.
- **A shared Annual Pass link previews as that rider's year**: their name, ride count and summary picture, instead of the generic card.
- **Links to the homepage and the Annual Pass show a preview card** with a picture when pasted into messages and social apps.
- **The Annual Pass is open to every rider**: the Pass button on the dashboard now shows for everyone.
- **Oakville and Oakville Transit are one agency**, so the Annual Pass doesn't count it twice when texted rides and PRESTO rides spell it differently.
- **A shared Annual Pass ends with Get yours and See Ryan's profile buttons** along the bottom, with the date at the top.
- **transitstats.fyi/r goes to Ryan's profile**, and his Annual Pass prints that shorter address.
- **With a public profile, the Annual Pass shows your profile address** (transitstats.fyi/user/…) on its last screen and share pictures, and a shared story links to it.
- **Stop sharing your Annual Pass link**: one button in the share sheet turns the link off.
- **A new homepage that shows what TransitStats does**: log a ride by text or stop-sign photo, see your map and numbers, ask questions about your riding, and the Annual Pass. Log in opens over the page.
- **The Annual Pass summary's "Ryan's 2026" sits where the year does on every other screen.**
- **Share a link to your Annual Pass story**: anyone with the link can watch it, no sign-in needed. Nothing is public until you tap Share a link, and viewers get a button to make their own.
- **Signed-out visitors to the Annual Pass see a landing page** with a sign-in button that brings them back to their Pass, instead of being sent straight to the login page.
- **The Annual Pass has a Try again button when trips can't load**, and a late connection error no longer replaces a story that's already playing.
- **Annual Pass hides your nickname's mascot in the story**: a raccoon peeking out from behind the fall pumpkins, a bagel stand, bodega cat, sourdough loaf or umbrella in the station, or a small Bean by the summer lake. Only your own, and riders with no city mascot see nothing extra.
- **Annual Pass station is no longer barren**: tiled walls, pillars, benches, posters and a few people waiting, plus a wall sign with your most-used stop (left out when it can't be named).
- **Annual Pass copy**: a light year reads "Less than an hour on board" with a capital at the start of a sentence, and the busiest-month line no longer says "more than 1 a day" when the average is exactly that.
- **Annual Pass: holding your finger down now freezes the whole story**, not just the progress bar (the train, seasons, copy and station used to keep going). Letting go, or an interrupted touch, carries on from the same moment, and a long press never counts as a tap.
- **Annual Pass on iPhone: the area behind the status bar and bottom toolbar now matches the scene colour** instead of staying light grey around a dark scene; the story stays inside the safe area.
- **Annual Pass: the train now drives into a snowy mountain's tunnel** at the end of the year, instead of a dark slab sliding over the screen; the dark inside then becomes the station.
- **Annual Pass wording**: the winter line now says "in January and February" (it read as if December were included), the night screen says "than on any other route", and the latest-ride time drops needless minutes ("11 pm", "2:08 am").
- **Fixed being signed out at random when coming back to an open tab.** A sign-in that had gone stale for a moment was read as "not invited"; the app now renews it and checks again first.
- **The Annual Pass can be shared**: a Share button on the last screen makes a story picture of your nickname, your year or your top routes. Admins only for now.
- **On phones, the stats card now sits at the bottom on both the dashboard and profiles** as a panel like Apple Maps', with a small gap around it, so the map gets the top of the screen.
- **Fixed two overlapping logos** on your profile when you're signed in.
- **The Annual Pass ride number sits higher**, so "rides on transit." stays clear of Instagram's reply bar in a screen recording.
- **The Annual Pass summary screen labels its route lines** with their route numbers, like its share picture.
- **The Annual Pass counts an agency once even when trips spell it two ways** (NFTA and NFTA Metro).
- **The full-size share picture now shows on the live site** (it was a broken image there).
- **Annual Pass share pictures open full size** when you tap one, with Share and Back under it, so you can read it before sharing.
- **On iPhone the area under the seasons scene matches its ground** instead of the sky colour.
- **On iPhone the December train now drives into the tunnel mouth**, instead of passing behind the mountain.
- **The Annual Pass night-to-winter change is slower**: the city fades and the snow falls at an easier pace before the train sets off.
- **The Annual Pass names numbered routes in full** ("the 510 Spadina"), and the Share panel slides up instead of popping in.
- **The Annual Pass nickname line trails off ("it'd be…")** before the name appears.
- **Pages opened by their short address (like /pass) pick up a new release straight away**, instead of the phone showing the old version for up to an hour.
- **Holding to pause the Annual Pass on a phone no longer brings up copy and paste.**
- **The Annual Pass summary lists your top routes when their map lines aren't available**, on the screen and the share picture, instead of a half-empty page.
- **The Annual Pass night skyline shows your city's landmark**: the CN Tower, Empire State Building, Willis Tower, Transamerica Pyramid, Montreal's Olympic tower or Vancouver's Harbour Centre.
- **A fourth Annual Pass share picture**: the top routes as a ranked list, with different numbers from the summary picture.
- **The Annual Pass summary picture labels its route lines** with their route numbers.
- **The dashboard's Recap button is now Pass**, opening the Annual Pass. Admins only for now.
- **Annual Pass notes a light year**: under 10 rides it says "Just getting started", and a few rides after dark get "Mostly a daytime rider" (never both).
- **Annual Pass skips the night screen for riders with no rides after dark**; their number falls as the first snow of winter instead.
- **Transit Wrapped is now the Annual Pass, at /pass.** Your year plays as a short story that ends with your transit nickname; /wrapped forwards there. Admins only for now.
- **The sign-in page no longer flashes when you're already signed in.** Opening the site now goes straight to your dashboard.
- **Your own profile has a Dashboard button** in the menu, so you're not stuck relying on the logo to get back.
- **A page left open through an update reloads itself** when it needs code the update replaced, instead of buttons like Settings silently doing nothing.

### Texting

- **Amtrak rides use the local time of the station you boarded at**, instead of New York time everywhere.
- **Stop names read the same in every text, ASK answers included**: extra tags like "- Subway" and "South Side" are dropped everywhere, and choices that would look identical show their full names.
- **The "forgot to end your trip?" check now compares against the right time of day**: it looks at how long that ride usually takes around the hour you boarded, not an unrelated hour.
- **Text replies now have a daily limit of 50 per rider.** Past it, one notice goes out and replies stop until the next day; trips are still saved, and a question needed to save one still gets through.
- **A stop-sign photo with more than one route names the stop** in the "Multiple routes" question, instead of just its number.
- **"512 St Clair West" starts at St Clair West Station** instead of St Clair Station: a trailing West/East/North/South that is part of a real stop's name stays in the name.
- **"St.Clair West Station" now reads "St. Clair West Station"** in replies, with the space after the period.
- **Numbered "Where to?" choices only list stops on your route.** A 127 start no longer offers a 510 stop; if the route's stops can't be checked, no numbered choice is offered.
- **Where-to suggestions no longer name a stop behind you**: a northbound Line 1 ride from College could be offered Spadina. When your starting stop can't be placed on the line, no guess is made.
- **"Where to?" choices drop the street-side wording**, so you see "Spadina Ave at Nassau St" instead of "... South Side" (kept only when two choices would otherwise look the same).
- **The "which stop?" question leaves out stops going the other way**, so a northbound ride at Fleet / Bathurst starts at the northbound stop without asking.
- **A stop-sign photo no longer asks about routes that aren't running**, so a daytime photo showing an overnight route just starts your ride.

## [1.52.0] — 2026-12-18

### Website

- **Subway lines read as "Line 1" on Recap and Wrapped cards**, instead of a bare "1" that looked like a bus. A four-digit ride count no longer runs into the word "rides".
- **Your dashboard loads much faster.** It gets your totals and map ready-made from the server instead of downloading every ride and every stop, and starts with what it showed last time. A ride you text in shows up a few seconds later.
- **Your profile page knows you're signed in** whenever the rest of the site does, so the menu no longer goes missing.
- **Profiles, share pictures and the dashboard now place every ride the same way.** Rides logged by stop number could land on another stop across town on a profile, and could count toward the wrong stop in habits, guesses and ASK.

### Predictions

- **Trip-start texts now suggest up to 2 likely stops instead of at most 1.** Guesses used to be hidden unless they were over 60% sure, which only one could ever be, so 4 in 10 trips got no suggestion. Over the last 7 weeks the right stop would have been offered 72% of the time instead of 52%.
- **Weekly prediction grading also checks the top 3 guesses**, not just the first one.

## [1.51.0] — 2026-12-17

### Texting

- **Photos of TTC stops no longer start trips at stop "898882".** That's the number the sign tells you to text, not the stop. When the app asks which route you're on, you can now reply with the route itself (510 or 510A), not only its place in the list.
- **Stop photos are now read by a current Google model we chose and tested.** Google retired the old one on December 1 and had been passing photos to a replacement on its own.
- **Texts show the station name, not the platform.** Trip-end confirmations (and starts, status and stop choices) said "Queen's Park Station - Northbound Platform"; they now say "Queen's Park Station". Your saved trip keeps the exact platform.
- **"END 1" no longer ends your trip at a random stop.** A bare number now only picks a destination when numbered choices were shown, and a stop code that isn't on your route and direction asks where you got off and keeps the trip open.
- **Stops typed with the streets the other way round, like "King / Yonge", now match.** Where a corner has a separate stop for each direction, your route and direction pick the right one, including when you end a trip; if that still leaves more than one, you're asked as before.
- **Fixing a stop by text keeps what you typed.** Replying 1 to a stop suggestion, or picking a stop from a list, now links the stop you meant to the trip instead of replacing your wording with the stop's official name.
- **A misspelled stop gets a suggestion.** If a stop you text when starting or ending a trip doesn't match, you're asked whether you meant the closest stop on your route (often it's phone autocorrect); reply 1 to use it. When two stops are spelled about as close, the one you ride more on that route is suggested.
- **Texting a note after a trip always attaches it.** Notes were refused when the last trip's stops hadn't been matched to a known stop.
- **"Nord", "Sud", "Est" and "Ouest" are read as directions.** "Sud" used to be saved as a transit agency, which left the trip's stops unmatched and passed the made-up agency on to the next trips.
- **FORGOT and "start over" no longer count as a finished trip.** The unfinished trip was being graded as a wrong prediction and checked for transfers, which skewed accuracy.
- **A message that failed to process can be sent again.** Retries and resends used to be dropped as duplicates even though nothing had happened.
- **STATUS, STATS, INFO, ASK and number replies like "1" always work**, instead of being ignored when sent twice within 5 minutes.
- **"END TRIP" and "stop the bus" end your trip like plain END**, instead of saving "Trip" or "The Bus" as the stop.
- **Starting a trip at a station no longer asks you to pick between two copies of the same station.** A short name like "Keele" that the stop list holds twice now matches the one station; same-name stops far apart still ask.
- **A new trip text like "2 Spadina West" no longer picks option 2** when a stop question is open; only a bare number does.
- **Trip learning, habit updates and agency refresh now finish before the system shuts down**, instead of sometimes being cut off.
- **Slow-trip warnings compare against the right hour of day**: trip times are now filed under the hour the trip started, in its own time zone.
- **SETTINGS AGENCY works for riders who have no profile yet**, instead of failing.
- **Likely route typos get a "Did you mean 510?" question** (admins only for now). The trip still starts with the route as texted; replying 1 switches it to the rider's usual route at that stop.
- **"END 510" now ends an open 510A or 510B trip.** It used to reply that the routes didn't match. A branch still never ends a different branch.
- **Route counts treat "510a" and "510A" as one route** on the dashboard, in ASK and in the STATS reply, instead of listing the same route twice. Branches (510A, 510B) and labels like "510 Shuttle" still count separately.
- **Every new trip saves its direction in the app's standard form**, whichever way the text was read: "SOUTH", "North" or "WB" are stored as Southbound, Northbound and Westbound instead of as typed, so the same direction no longer splits into several. Destination-style directions like "Downtown" are still kept as typed.
- **Trip texts, ASK answers and time-zone lookups now run on Claude** instead of Gemini, the pick from a side-by-side test on real messages. Stop-sign photos still use Gemini.
- **ASK replies stay plain text and never say "I"**, including when the message isn't really a question.
- **ASK counts months with no trips as 0** instead of leaving them out, so a gap in logging shows up rather than being skipped, and all-time totals now include the dates of your first and last trip.
- **ASK tells apart routes that share a number**, like Line 1 in Toronto and Montréal, which were added together. It can also say what time of day you ride, when your longest streak was and which ride was your longest.
- **ASK can search your rides by several things at once**: when you last rode a route or used a stop, your busiest day, your longest break, or one route at one time of day. A route now includes its branches in ride times, so the 510 counts the 510A and 510B.
- **ASK can answer questions about transit agencies**, such as how many you have ridden or which you ride most. It used to guess from stop names.
- **ASK says when something isn't in your trip data** instead of estimating an answer from other details.
- **ASK totals now count every trip and agree with each other.** Trips without an end time, such as imported history, used to be left out of all-time answers, so ASK could report 1,146 trips for a rider with over 3,000 logged, and a month could differ by one depending on how the question was worded. Every count now comes from the same set of logged trips; trip lengths still use only trips with an end time, and the reply says how many.
- **Trips taken in another time zone land on the day they happened, everywhere.** A late-evening trip in Los Angeles used to count as the next day on the dashboard and in ASK, and ASK showed its time in Toronto time. The dashboard, recap, public profile and ASK now all use each trip's own time zone.
- **The STATS reply counts trips the same way as the dashboard and ASK.** It used to count only trips with an exit stop and skip imported PRESTO rides, so its 7-day and 30-day numbers could come out lower.
- **The dashboard, public profile and ASK now give the same totals.** They used to count with separate code, so the same question could get different numbers. ASK now includes imported PRESTO rides the same way the dashboard does.

### Reliability

- **A finished trip's travel time is no longer occasionally skipped when learning your network.** The database sometimes rejected the save as expired; it now retries with a fresh save.
- **Server logs no longer contain riders' phone numbers, emails or the text of replies.** A few log lines printed them in full; they now go through the masking logger, which also masks numbers and emails quoted inside error messages, and a test blocks new ones.
- **Website crashes and server errors are now reported to us** (Google Cloud Error Reporting, with an hourly-capped email alert), so bugs surface before riders mention them. Reports carry no emails, phone numbers or URL query strings. The saved sign-out breadcrumb is uploaded too, so a session-loss bug can be diagnosed without reproducing it.

### Website

- **The dashboard no longer shows old totals when you come back after a while.** It stays in its loading look until your latest rides arrive, instead of starting with months-old numbers and "0" for the last 7 days.
- **On a phone, the dashboard and public profiles now show your map.** The stats card was covering it and your stops sat right behind the card; it's now less than half as tall and the stops are framed in the open part. The header fits too: on a phone, Log out moves to Settings → Account. Settings shows all its tabs on a phone too, not just Account. The zoom buttons are hidden on touchscreens, where you pinch instead.
- **Stops that share a name or number with another stop now show in the right place on the dashboard map.** Hamilton was hit hardest. Cedarvale, St Clair West and Glencairn stations are also fixed on profiles and share pictures. Profiles now pick up stop corrections, even for rides that had the old location saved.
- **Recap and Wrapped print the right number of rides the first time**, instead of printing one number and then changing it once imported PRESTO rides arrived.
- **Settings opened from your profile page shows your custom link again**; it only showed from the dashboard.
- **The maps now credit OpenStreetMap**, as its licence asks.
- **The map is just your stops now.** The travel corridor map was slow and rarely used, so it's gone; old links open the dashboard.
- **Share your map as a picture.** Share, on your dashboard, in Settings and on profiles, opens a panel that shows the picture before you save it: your map zoomed in on where you ride most, with your name, dates and totals. Pick the period and a Square or Tall shape; Tall fills a phone screen and keeps your name and link clear of Instagram's story buttons. Your profile link is there to copy too, and link previews use the same design.
- **The empty dashboard now says "Import your trips"** instead of naming PRESTO only, to match the general import page.
- **Recap and Wrapped are now one simple phone screen**: your ticket prints into view on its own, with Save image and Share underneath, instead of a side panel and a Print button.
- **Going back to the dashboard opens the map where your trips are**, instead of flashing a zoomed-out view of the region first.
- **Your name's "'s" on the dashboard and profile card is now as bold as the name.**
- **Refreshing the dashboard no longer flashes "No rides yet — import your PRESTO history" and zeros** while your trips load; the card keeps its loading look until they arrive.
- **Transit Wrapped: your year of rides on an annual pass you can share**, at /wrapped (admins only for now), with the year's rides, hours, top routes and a bar for each month. It's made for phones; on a computer it tells you to open it on your phone.
- **The import page is now a general "import your trips" page.** PRESTO works as before, and you can tell us which other card or transit system you want supported.
- **Stop details can no longer be copied from a far-away stop that shares a number.** New stops only take routes and direction from a transit-data entry within about 150 m, so a wrong stop code can't give a stop another stop's routes.
- **Profile pages open in a second or two instead of up to 12.** Your totals and map are saved ahead and updated when your trips change, instead of being recounted from every trip on each visit.
- **The Primary agency setting is gone**; texted trips use the agency you ride most lately, as they already did by default.
- **You can link or unlink your phone from Settings → Account.** Linking texts your phone a 6-digit code to enter, instead of texting REGISTER and waiting for an email.
- **You can delete your account** from Settings → Account through a short two-step flow: see what goes, optionally download your data first, then tap twice to confirm. It removes your trips, profile, imports, phone link and invite, then signs you out; your public profile link stays reserved so nobody else can take it. Admin accounts can't be deleted here.
- **You can download your data** from Settings → Account: one .zip with your trips, profile and imported PRESTO rides as JSON, plus your trips as a spreadsheet (CSV).
- **Settings are grouped into Account, Profile, Preferences and Import.**
- **Settings shows the phone you linked by text**; it said Not linked.
- **Settings is plainer**: each tab's rows sit straight in the panel with thin lines between them, instead of in a second box inside the window.
- **Importing starts by choosing where your rides come from**, and the PRESTO steps fit on one screen. What you've already imported now shows as a small note on the PRESTO card.
- **Your profile name is now asked for as your first name**, and names with swear words are turned away.
- **Recap is admin-only for now.** The Recap button and page are hidden from other riders.
- **The header buttons (Recap, Profile, Settings, Log out) are slimmer** and sit closer together, so they take less room above the map.
- **Style updates show up right after a release** instead of up to an hour later, so new parts of the page no longer appear unstyled.
- **Saving no longer stops working about an hour after you sign in.** Sign-ins couldn't renew, so saves and imports hung until you signed in again; this was a Google Cloud key setting, fixed for the website and the iOS app.
- **Settings → Sharing shows your real sharing setting.** It could show sharing as off and your identity as ??? when your profile was public.
- **Imported PRESTO rides are matched to your stops when you import them**, and the match is saved, instead of being worked out again every time the map loads. The import preview now shows how many rides match a stop, rather than promising a later matching step that never ran.
- **The PRESTO importer now takes your Transaction History export too**, which is the only PRESTO export that lists rides taken on a monthly pass. It brings in every ride in it: pass rides, paid fares, free transfers and GO rides. A ride already imported from the Transit Usage Report is skipped, so nothing is counted twice.
- **Far more imported PRESTO rides find their stop**: stops missing from your own stop list are looked up in the agency's full stop list, a station matches its platforms, both directions of a stop count as that stop, and names PRESTO cut short still match. On a full year of rides, matches went from 81% to 97%.
- **Imported PRESTO rides now count toward your stop totals** wherever they matched a stop, on the dashboard, your public profile and in ASK. They still stay out of route and trip-time figures, since PRESTO doesn't record a route or where you got off.
- **The PRESTO import is now a few short screens**: follow the steps to get your Transaction History (it covers every ride from the last two years), drop in the file, check what will be added on a small map with your new stops highlighted, and see how many rides were added. Older years come from the Transit Usage Report. It used to be one long form whose instructions only covered paid fares. A ride PRESTO lists twice in its export is counted once.
- **Imported rides that couldn't be matched to a stop are tried again** once a day when your dashboard loads, so they find their stop once it's added. The import screens show how many matched right away and how many will be matched later.
- **Changing "Map stops" in Settings updates the map right away**, and a new device shows the setting you saved instead of always starting on boarding stops.
- **The map no longer loses stops** when your stop list refreshes in the background after a day.
- **A failed save in Settings now says so and undoes the change**, instead of showing a new name or a public profile that never saved.
- **Signing out in another tab now signs you out here too**, instead of leaving an empty dashboard.
- **A trip left open past 6 hours moves into your totals** without reloading the page.
- **Turning your public profile private hides it within a minute**; it used to stay visible for up to 10 minutes. The list of every username can no longer be read by anyone, and a malformed profile link shows "not found" instead of failing.
- **The "Your TransitStats" title fits its card evenly** instead of running closer to the right edge.

### Map and dashboard

- **Map pin popups show just the stop name.** A stop you both board and exit at used to say only "Boarding"; the boarding/exiting filter already shows which way a stop was used. Guessed exits still say no exit was recorded.

### Fixes

- **A stop code can no longer land on a different stop.** Looking up a code (like 2040) could land on another stop that listed that number as an alias, so the wrong stop's name and place got attached. Codes now match only a stop's own code, and a bare stop code is never stored as another stop's alias.
- **TTC stops with the wrong stop number are fixed.** They had another stop's number (for example Spadina at Queen carried the code of a stop on Bathurst), so lookups by number could land on the wrong stop. Each now has its own TTC number (23 stops in all), and duplicate entries at Dufferin Park and Queens Quay / Lower Spadina are gone, including one with a made-up number.
- **GO Transit shows up once** in the agency list, and imported PRESTO rides use the same name as texted trips.
- **The agency count merges spelling variants of one agency**, such as NFTA and NFTA Metro, on the dashboard and public profile as ASK already did. The default-agency list in settings shows each agency once too.
- **Vehicle numbers in loosely worded trip texts are saved.** A text like "on the 510 at Spadina, car 4412" started the trip but dropped the vehicle number.
- **Stops that share a name with another agency's stop stay with the trip's own agency.** A TTC or GO trip to Union Station was being matched to LA Metro's Union Station bus plaza (and Kipling, Finch and VMC had the same problem), which could split or mix end-stop guesses and their grading. Names now resolve to the trip's agency first, on the map too.
- **Stops tagged Metrolinx count as GO Transit**, so a GO trip finds its own stop even when the stop library files it under Metrolinx. Trips logged as Metrolinx also count as GO in agency totals. Stop-library checks, PRESTO import matching, PRESTO GO tap pairing and the public profile map also treat GO, GO Transit and Metrolinx as one agency.
- **The V4/V5 end-stop models use the same agency-first stop matching**, in training, in the offline accuracy test and when they predict, so they no longer learn or score TTC/GO Union Station trips as LA Metro's bus plaza.
- **The weekly retrain check now grades end stops within the trip's agency too**, matching live grading. Its first run compares against the minimum-accuracy floors instead of last week's models.
- **Texts the app couldn't read no longer count as trips.** They have no route, stop or time, and were inflating trip totals on the dashboard, public profile and in ASK.
- **End-stop guesses treat "Spadina and Nassau", "Spadina & Nassau" and "Spadina/Nassau" as one stop** when they're graded and when they're made, the same rule the weekly retrain check already used, so live accuracy and the check agree.
- **Stop counts in the recap and ASK no longer count spelling variants as separate stops**, so "stops touched" and ASK's stop answers no longer run high. Two stops with the same name at different agencies show the agency, like "Union Station (GO Transit)".

### Security

- **A very long stop name in a text can no longer slow the text-message server down.** The "did you mean" spelling check now skips over-long names instead of scoring them.
- **Removed an unused admin stats endpoint** that could still read sign-in activity and ASK logs, and stopped allowing the retired beta and admin sites to use the shared sign-in.
- **Patched a slow-pattern bug in the Firebase library** the website uses, where a crafted search pattern could tie up the page.
- **Patched the text-message server's web request library** so login details can't be passed along when a request is redirected to another site, and closed two lower-risk file-search issues.
- **A text padded with thousands of spaces or tabs can no longer slow the text-message server down.** Two message checks (repeat-text detection and picking a numbered stop) used patterns that took far longer on long runs of blank space.

## [1.50.0] — 2026-10-25

### Texting

- **Sign up by text.** People on the invite list can text the number to get set up, and a website sign-in link arrives by email.
- **Stop matching finds the right stop more often**, including stations typed as a platform and stops entered by code.
- **Texted trips no longer get a made-up agency.** Directions and typos are read correctly, and nicknames like GO are recognized.
- **Fewer dropped or mixed-up trip texts**, and no more false "trip not ended" prompts on spotty signal.

### Predictions

- **End-stop guesses are right on 46% of trips, up from 28%**, and are only shown when they're likely right.
- **Predictions keep each city separate**, so a trip elsewhere no longer affects your usual habits.

### Map and dashboard

- **Travel corridor map.** A heatmap of your repeated trips along real routes.
- **Settings opens as a panel over the map.**
- **Click a map line or stop to see its name.**
- **Removed the Routes page and the Trip Paths beta**, keeping the map as the main view.
- **Maps and the dashboard load more reliably.**

### Recap and PRESTO

- **Monthly Recap.** A shareable card for last month's rides.
- **PRESTO import for everyone**, with step-by-step instructions and a preview of what it will import.
- **PRESTO imports are more accurate.** Rides land on the right day, GO tap-ins and tap-outs pair into one trip, and refunds are left out.

### Accounts and sharing

- **Phone-only accounts can link an email.**
- **Public profiles are open to every account.**
- **Clearer sign-in on phones**, and idle tabs stay signed in.
- **Social preview cards show your full ride map.**

### Security and privacy

- **Phone sign-in is protected against abuse.**
- **A number added by invite must be confirmed** before it can see or change your data.
- **Closed privacy leaks** in public profiles and prediction models.
