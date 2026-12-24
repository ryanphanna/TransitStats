# Changelog

All notable changes to this project will be documented in this file.

See [CHANGELOG_ARCHIVE.md](CHANGELOG_ARCHIVE.md) for earlier history.

**See also:** [Intelligence notes](docs/INTELLIGENCE.md) · [Transfer Engine notes](docs/TRANSFER_ENGINE.md) · [Network Engine notes](docs/NETWORK_ENGINE.md)

## [Unreleased]

### Annual Pass

- **Your year on transit is now a story you tap through**, at transitstats.fyi/pass: your rides, seasons, night rides, longest ride, top routes and stops, ending with your transit nickname. It replaces Transit Wrapped, and old Wrapped links go there. The dashboard has a button for it.
- **It's set in your city**: Toronto, Montreal, Ottawa, Calgary, Vancouver, Seattle, San Francisco, Denver, Chicago and New York each get their own skyline landmark, and an animal that hides in a different season each time you play it.
- **Share it as a picture or a link**: four pictures to save or post, or a link that plays your story for anyone, no sign-in needed. Nothing is public until you share, and you can turn the link off.
- **Shared links show a preview** with the rider's name, ride count and summary picture.
- **It adapts to the year you had**: few rides, no night rides, a season off, or a PRESTO file with no routes in it.

### Joining and adding rides

- **Join with an invite code** and your email, right from the homepage.
- **Log in with your phone or your email**, in the same field.
- **A welcome screen for new people**: import your rides, connect your phone to text them, or look around first.
- **A new import page for PRESTO rides**: follow the steps yourself or copy instructions for your own AI, then check your rides on a map before adding them. If you have another card, you can request it.
- **You can get 10 sign-in texts a day instead of 5**, and the limit message says how long to wait.

### Website

- **A new homepage** that shows how TransitStats works, with pictures that play as you scroll.
- **You pick your own emoji link** for your public page, and the page has your first name on it. New accounts were given a random link that couldn't be changed and didn't work.
- **On phones, the map fills the screen** and your stats sit in a panel at the bottom. On iPhones it runs behind the clock and Safari's toolbar too.
- **A station and its platforms now count as one stop**, so your top stops and stop totals are no longer split.
- **Older rides in other time zones count on the right day and hour**: rides saved without a time zone used Toronto's.
- **Your own profile has a Dashboard button**, and Settings is tidier on phones.
- **Links to TransitStats show a preview card** in messages and social apps.
- **Fixed being signed out at random** when coming back to an open tab.
- **Fixed Log out looking broken**: it was quietly waiting for a second click, and now takes one.
- **Fixed buttons like Settings doing nothing after an update**: a page left open now reloads itself.
- **Fixed the sign-in page flashing when you're already signed in.**
- **Fixed profiles missing updates when many rides changed at once.**

### Texting

- **Say where you got off when you forgot to end a ride**: after texting a new ride, reply END and a stop. The old ride keeps that stop and the new one starts.
- **VIA and Amtrak rides can stay open for up to 7 days**, so you can text the end of a long or late train. After 6 hours the end used to be refused. Amtrak rides also use the local time where you boarded, not New York's.
- **Your first text works without naming an agency**: it uses the one on your imported rides, or asks. New accounts could also get no reply at all.
- **ASK handles more kinds of questions**, like your longest ride, when a streak happened, or rides that match several things at once. It also tells apart two agencies' routes with the same number.
- **Chatty texts like "im on the bus lol" explain how to log a ride**, instead of saying stats questions are a premium feature.
- **Fewer needless questions**: you're no longer asked about stops going the other way, or routes in a stop-sign photo that aren't running.
- **Stop names read the same in every text**, without extra tags like "- Subway" or "South Side".
- **"512 St Clair West" starts at St Clair West Station**, not St Clair Station.
- **A ride texted again after DISCARD now starts.** It was ignored as a repeat for five minutes.
- **The "forgot to end your trip?" check compares against the right time of day.**
- **Replies are limited to 50 a day per rider.** Your rides are still saved after that.
- **Added VIA Rail and Culver CityBus, and fixed two agency mix-ups**: Reno rides picked up Quebec City stops, and Oakville Transit counted as two agencies.

### Admin

- **A monthly texting alert**: admins get one text when the month's total reaches a set level, 2,000 by default, so the bill can't grow unnoticed.
- **Fewer wrong exit suggestions**: a 127 ride could be offered a 510 stop, and a northbound Line 1 ride from College could be offered Spadina.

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
