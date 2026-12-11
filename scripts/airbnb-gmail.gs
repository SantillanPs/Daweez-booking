// Daweez: Airbnb inquiries to the front desk.
//
// Runs inside the hotel Gmail (script.google.com, signed in as the hotel Gmail). Every 5 minutes it takes the new
// emails from Airbnb and hands each one to the app's `airbnb-mail` function, which turns an inquiry or a request
// to book into a request on the front desk's bell. Nothing is sent to the guest and nothing in Gmail changes.
//
// Set up once:
//   1. script.google.com → New project → paste this file → Save.
//   2. Fill URL and KEY below (KEY is the `airbnb_mail` row of app_settings in the database).
//   3. Pick `setUp` in the toolbar → Run → allow it to read Gmail. It hands over the last 2 days' emails and
//      starts the 5-minute timer.

const URL = 'https://ctbqxcxqfsrbgzfcmntw.supabase.co/functions/v1/airbnb-mail'
const KEY = 'PASTE_THE_KEY_HERE'

function setUp() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t))
  ScriptApp.newTrigger('handOver').timeBased().everyMinutes(5).create()
  handOver()
}

function handOver() {
  const props = PropertiesService.getScriptProperties()
  const done = JSON.parse(props.getProperty('done') || '[]')
  const seen = new Set(done)
  const threads = GmailApp.search('from:airbnb.com newer_than:2d', 0, 30)
  for (const thread of threads) {
    for (const m of thread.getMessages()) {
      const id = m.getId()
      if (seen.has(id)) continue
      const html = m.getBody()
      const links = [...new Set((html.match(/href="(https?:[^"]+)"/g) || []).map(h => h.slice(6, -1).replace(/&amp;/g, '&')))]
      const r = UrlFetchApp.fetch(URL, {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'x-key': KEY },
        payload: JSON.stringify({
          id, from: m.getFrom(), subject: m.getSubject(),
          date: Utilities.formatDate(m.getDate(), 'Asia/Manila', 'yyyy-MM-dd'),
          text: m.getPlainBody().slice(0, 15000), links: links.slice(0, 80),
        }),
      })
      // A busy AI (503), a fault, or a wrong KEY is tried again in 5 minutes; anything it answered is done.
      if (r.getResponseCode() >= 500 || r.getResponseCode() === 401) { console.log('Not handed over', r.getContentText()); continue }
      console.log(m.getSubject(), r.getContentText())
      seen.add(id)
      done.push(id)
    }
  }
  props.setProperty('done', JSON.stringify(done.slice(-300)))
}
