# Changelog

All notable changes to this project will be documented in this file.

See [CHANGELOG_ARCHIVE.md](CHANGELOG_ARCHIVE.md) for earlier history.

**See also:** [Intelligence notes](docs/INTELLIGENCE.md) · [Transfer Engine notes](docs/TRANSFER_ENGINE.md) · [Network Engine notes](docs/NETWORK_ENGINE.md)

## [Unreleased]

### Map

- **Street corners now read one way everywhere a stop is shown**, "Carlton / Dundas", whichever sign the agency or your text used. Saved rides are unchanged.
- **No more thin light lines across the map** at some browser zoom levels, where the edges of map tiles met.

### Counting

- **The countries total now covers Belgium and many more agencies**, which had no country before, and a San Diego ferry is no longer counted as Canada.
- **Rides at more agencies outside Toronto use local time and local sunset**, instead of falling back to Toronto's.
- **An imported GO tap-on that cost $0.00 is its own ride again**, instead of being taken as the end of the ride before it.
- **A GO ride charged partly at tap-on and partly at tap-off now counts once**, with its exit stop on the map. Imported Transit Usage Reports counted it as two rides.
- **"This month" and "This year" on a profile, and its first and last dates, go by each ride's own local date**, so late-evening rides no longer land in the wrong month.
- **A current streak no longer reads zero** when your latest ride is already dated tomorrow where you're looking from.
- **One agency typed with different capitals now counts once.**
- **Asking for rides between an hour and that same hour no longer returns every ride.**
- **The same route number at two agencies now counts as two routes**, so route totals go up for riders of more than one system.
- **GO's LSW now counts with Lakeshore West, and UP with UP Express**, instead of showing as separate routes.
- **A route's branches, shuttles and short turns now count as one route** (510A and a 510 shuttle are the 510), except where the letter is a different route, such as Pittsburgh's 61A and 61B. Your rides keep the labels you saved.
- **An agency's full name now counts with its short one** (New York City Transit is NYC MTA, Los Angeles Department of Transportation is LADOT).

### Accounts

- **Invite codes, names and shared-pass links no longer reach Google Analytics**: it now gets only a general page address, without codes, emails or sign-in links.
- **Delete account now also removes your shared Annual Pass links, your export requests and a few other leftover records**, which used to stay behind.
- **Times in your downloaded trips use the same time zone as your totals**, instead of your browser's when a ride had none saved.
- **Your saved Boarding or Exiting map choice now wins** over an older one remembered by the browser, and the dashboard map follows it without opening Settings first.
- **The Dashboard button now shows on your own profile when you open it through an older or emoji link.**

### Texting

- **A corner your agency writes with a "+" is now found when you text it with "at" or with the streets the other way round**, as long as we know the stop serves your route or no route is given.
- **A stop photo no longer asks about routes that aren't running**, such as an overnight route in the afternoon.
- **A ride on another agency is no longer saved under your usual one** when the stop or your past rides show otherwise; when a stop code could be either, you're asked.
- **A photo's caption is now read**, so a route, direction or stop named there is used instead of being asked for again.
- **A reply that isn't a stop is no longer saved as your boarding stop**: you're asked again, and can still use it as typed.
- **A comment about your ride no longer ends it or starts one**: "almost at Main", "the 12 short turned at Elm", "waiting for the 12" and "stop is closed" were taken as commands. Texting that you got off, or END and the stop, works as before.
- **Fixed a ride texted as a sentence being saved under a route called "Getting"**: "Getting on the 506 at Main headed westbound" is now read as a sentence instead of taking its first word as the route.

### Joining

- **"Check your email" now says to look in your junk folder**, since sign-in links can land there.
- **An invite link now keeps its code on a browser with an old login that no longer works**, instead of dropping you on a blank homepage.

- **New people can add their first name on the welcome page**, so their page isn't titled "Traveler".
- **After an import, if your page is private, you're asked whether to share your map**, so people don't have to find the switch in Settings. Nothing becomes public unless you press the button.
- **The import page warns that getting your file from PRESTO can take a lot of clicking**, so it doesn't look like a quick five-step job.
- **Getting your PRESTO file is two simpler screens**: pick how you'll get it, then see just that way and where to add the file.
- **"I have an invite code" is now a proper button on the sign-in card**, because new people missed the small link and waited for a log-in email that couldn't let them in. It opens a box for the code on the same card, so there's no second form to fill in.
- **An invite can be a link**: transitstats.fyi/?code=YOURCODE opens the card with the code filled in, so there's less to type.
- **Sign-in emails now look like TransitStats** and come from transitstats.fyi, so they're easier to recognize and trust. If ours can't be sent, the old one still goes out, so nobody is locked out.
- **A sign-in link takes you straight in**, from any browser or mail app: just "Logging you in…", with no form asking for your email again.
- **Once your sign-in link is sent, the card says to check your email** in place of the form, so it's clear what to do next.
- **Connecting a phone by text works again**: the emailed codes and sign-in links were never actually sent. If a code can't be emailed, the reply no longer says it was.

### Import

- **The import now counts the same rides as your dashboard**: a GO trip with a tap on and a tap off was counted as two.

### Annual Pass

- **The raccoon's snowball now lands where you can see it**: if your busiest month was February, March or April, the train left before it hit the snowman.

### Stops

- **The website and the server now name the same stop** when a typed name fits more than one, so the Annual Pass agrees with the rest of the app.
- **Map stops are found under every name of an agency and every agency a stop serves**, and a stop no longer shows up for another city's agency.
- **Route numbers and subway lines only follow Toronto's rules on TTC rides**, so other systems' rides are no longer matched against TTC stops and lines.
- **Muni's N and T stops are recognized**, and typed stop names are found under every spelling of their agency.
- **Stop names that agencies publish in all capitals now show in normal capitals** on your map, public profile and in texts.

## [2.0.0] — 2026-12-24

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
