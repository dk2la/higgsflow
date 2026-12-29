# HiggsFlow: design

Agreed on 2026-12-26. Terms are defined in [GLOSSARY.md](../GLOSSARY.md), decisions with lasting
consequences in [adr/](adr/), and the order of work in [PLAN.md](PLAN.md).

## Goal

Working in Higgsfield's own interface is uncomfortable: it shows everything at once. HiggsFlow is a
desktop app where the whole path from an idea to a clip lives on one quiet Board, and Higgsfield does
the generating. The user's own Agents can do everything on that Board that the user can.

**Version 1 is done when** one real short piece is made without opening Higgsfield's site: write the
text, create two characters, keep the best images, link them into a scene, get a video. Then the
same again by asking an Agent, while watching it work.

**Not in version 1:** joining clips, paying through the API, other users.

## Board

- Five kinds of Node: Text, Image, Video, Audio, 3D. There are no technical nodes such as samplers.
- Ports are coloured by kind and come from the Model's own description. A Link fits only a Port of its
  kind, and loops are refused.
- Which Port a Link ends on decides its role: first frame, last frame, reference, or what else the Model takes, such as
  characters, a place or a video to work on. When the user does not aim at one, references come before frames.
- Text passes down: a "Characters" text linked to Anna and Max is put before both their prompts.
  Several texts go in the order they were linked, then the Node's own text, with an empty line between.
  The Node names each source and shows the full prompt on request.
- An Asset can also be put straight into a Port, without a Node for it: choose it with "+", or drag a Result
  or a file there. A Port for one file holds either a Link or an Asset, whichever came last.
- Changing the Model never drops Links or Assets. One the new Model cannot use turns red and says why. The text of a Node is one
  Port on every Model, also where Higgsfield calls it a dialogue.
- The full text of a Node, with what is passed down to it, has at most 250,000 characters. A Link or a text that would make
  one longer is refused, because texts linked in layers could otherwise grow until nothing works any more.

## Generating

- Nothing is generated until the user presses Generate. The button shows the credits; there is no
  further confirmation.
- The credits on the button are what Higgsfield asks for all variants, also while something is still missing on the Node. They follow
  the Model, the settings, the variants and the text. Text counts once it is saved, half a second after the last letter, and nobody
  waits for a price to go on typing. Zero, as for what a plan has for free, is shown as "free".
- While the credits are asked for, the button says "… credits" and not the old number. If Higgsfield names none, it says "? credits",
  and the Node says why. It asks again by itself when the reason may be gone.
- Asking for the credits uploads nothing. In place of the files of the user Higgsfield gets an id that belongs to no file. A few
  Models look into a file before they name a price. They get Higgsfield's own ids for the files, and as long as it does not have
  all of them, there is no price and so no Run, which the Node explains. What Higgsfield generated itself works there. A setting that
  names a file on the Mac is refused.
- Prices are remembered for an hour, by the Model and everything that would be sent, and forgotten when another workspace pays. Four
  are asked for at once, those first for which Generate was pressed.
- The app asks for the price once more before it sends anything. If it is higher than what was shown, or not known, nothing is
  sent and the Node says so, with the new number or the reason. While a new price is asked for, the number shown before it is the
  most a Run may take. Credits can be fractions.
- If more credits are asked than are left, the Node says so before Generate is pressed, and Generate is refused. The app asks for what
  is left at that moment, and takes off the credits of Jobs that Higgsfield cannot have charged for yet, such as those that wait for
  their turn. Runs started together have to fit into it together. If Higgsfield does not say what is left, it decides.
- What a Run is for is fixed when Generate is pressed. Changes made while its price is asked for do not get into it.
- A Node that cannot run turns red and says what to do. What is only still missing is said when the user presses Generate. What the
  Model does not take is said at once, also while the Nodes linked to it have nothing kept yet: which Links do not go together, and
  what to add, take out or set. This comes from the rules in the Model's description. What only Higgsfield knows arrives as a refusal,
  which the Node shows in Higgsfield's words.
- A text that is too long for the Model is never cut. The Node says by how many characters and what would help: at once if the
  Model's description has the limit, and otherwise as soon as Higgsfield was asked for the price. Characters are counted as
  Higgsfield does, so an emoji can be more than one.
- A setting that a Model requires and has no default for is shown on the Node, which names those that are not set.
- A Model that requires something the app does not support, such as the numbers of ready-made animations, says so at once and
  cannot generate. The same goes for a setting that wants the address of a picture on the web. If it takes something else in its place,
  such as a text, the Node says that too.
- A changed input marks the Node Outdated. It never runs again by itself. It is no change that Higgsfield lists the settings of the
  Model in another order, or new ones.
- Each Result has a Job of its own. A setting by which a Model would make several in one Job is not offered: the variants do that.
- New Results are added beside the old ones, in the Project and Node they were started from, whatever the user does
  meanwhile. Each remembers its prompt, Model, settings and credits, which the large view shows.
- A Run is saved before anything is sent, together with one Job for each of its Results. A Job waits, may need files
  to be uploaded, is being sent, was accepted by Higgsfield, and ends when its Result arrived or when it failed. Each step is saved
  before the next one is taken. The Node shows a place for each Result that is still to come, with the step it is at. Each Result
  appears when it is ready, and stays when another one fails.
- Up to four Jobs are on their way at once, for all Projects together, and the others wait in the order in which Generate was
  pressed. One that Higgsfield has had for a quarter of an hour no longer holds up the others.
- No Job is sent twice. That it is being sent is on the disk before Higgsfield's CLI is started. When nobody can know whether
  Higgsfield took it, because no answer came, the answer cannot be read, or the app stopped meanwhile, it is unclear. Only what is
  known to be a refusal counts as one, and anything else as unclear. Only a Job that Higgsfield refused because it no longer knew a file
  is sent once more: nothing was made, and nothing was charged.
- What became of an unclear Job only the user can say. The Node asks about it, and says that it may have cost credits, until it is
  settled, also when it generates again. "Look for it on Higgsfield" goes through the newest hundred Jobs of that kind the user has
  there, and shows with their pictures and times those that may be the one: of the same Model, made within a quarter of an hour of when
  it was sent, and not known as another Job of the app. Nor may a value or file that Higgsfield names surely be another one. What it
  does not name, or names in another way, speaks against nothing, nor does a file that was changed since: rather one too many is
  shown than one too few.
- The user takes one, and its Result comes to the Node like any other, also if it is still being generated. Or they say that none is
  theirs. If its Node is gone, and so is the Result it was made from, the question is beside the Trash, where its Result goes. A mark in
  the sidebar says that there is one, and so does the app before it deletes a Project. The app takes none by itself, not even if there is only one. While it is sending something else to the same Model, none can
  be taken, because it could be that.
- Finding nothing is said to be no proof: Higgsfield may name the Job later, names only the newest ones, and only those of the workspace
  that is chosen now. The user can look again, or have the app not ask again. If the app could not look, for example because the user
  is signed out, it says so and why, and there is nothing to answer.
- While a Node generates, its button says for how long already, in minutes, counted from when the user pressed it, also if the app was
  closed meanwhile. Only that number is drawn again, once a minute and only while the window is seen.
- Before a Job is sent, the disk needs room for its Result: 1 GB for a video, 500 MB for a 3D model, which can come with large textures
  in several formats, and 100 MB for anything else. One that waited more than a minute for its turn is only sent if it does not take more
  than when Generate was pressed.
- When the app quits or crashes, Higgsfield goes on with the Jobs it accepted, and at the next start the app waits for their Results
  again. Jobs that were still waiting, or whose files were being uploaded, are not sent any more: nothing starts, and takes credits,
  because the app was opened. The Node says how many were not sent. Quitting waits up to ten seconds for the answer about a Job that
  is just being sent.
- The app asks Higgsfield about an accepted Job at growing intervals of up to 45 seconds, and never gives up by itself, because
  the Job is paid for. The Node says what is in the way meanwhile, such as a missing connection or being signed out.
- When something did not arrive, the Node says how many Results and why, until it generates again: in a sentence of the app if it
  knows the problem, or else in Higgsfield's words, without the addresses in them. Content that was refused is named as such.
  Higgsfield gives no reason for a Job that it calls failed.
- If only some of the Results arrived, a second button generates those that are missing, and says how many credits that takes. It is
  there as long as the Node would still make the same. An Agent can ask for fewer Results than the variants of the Node, too.
- If a Result or the end of a Job cannot be saved, for example because the disk is full, the app goes on trying. A file that was
  fetched is kept until then.
- The Credits a Project used are those of its Jobs. A Job counts from when it began to be sent, whatever becomes of it, because
  Higgsfield may have charged for it. One that was never sent does not count. Trashing Results and deleting Nodes changes nothing.
- What was generated without Higgsfield is practice: placeholders for which no Credits were spent. It stays in its Project, has
  "Practice" written on it, and does not count as used. Everything from before pictures were real is practice, and so are the
  pictures of the example. It is never sent to Higgsfield: a Node made from it says that something real has to take its place.
- A Node generates once at a time. Beside that only an unclear Job of an earlier Run that the user took can be awaited, and what is
  made [of one of its Results](#upscaling-and-removing-the-background). If the Node is deleted meanwhile, its new Results go to the
  Trash.
- If a Model has a `mode` that must match its inputs, HiggsFlow picks the first that fits what is in the Ports,
  unless the user set it. The user can go back to "Automatic". It never picks a mode for another reason, such as a long
  prompt or duration, because modes such as `pro` take more credits. If the mode does not take a setting, the Node says so.

### Files that a Run is made from

- A file of the user leaves the Mac only for a Run that was started, when it is the turn of its Job. Putting it into a Port, linking
  Nodes, asking for the credits, waiting for an Approval and opening a Project upload nothing. Uploading takes no credits. The Node
  says "Uploading files…" meanwhile.
- A file is uploaded once, however many Results, Nodes and Projects have it, also when several Runs need it at the same moment, and
  after a restart. The app tells files apart by what is in them. So one that another program changed is uploaded as a new one.
- What Higgsfield generated is not uploaded. It goes by the id of its Job, unless another program changed the file.
- Higgsfield's ids are used only for the workspace they came from. After choosing another one, or signing in as somebody else, a file
  is uploaded again when it is needed, and the first ids are used again when the user comes back. The app asks for the workspace right
  before it sends a Job, and remembers it for the file that Job makes.
- Those ids are only in the app's own data. They are not in a Project file, the Activity, or anything an Agent reads.
- Higgsfield's CLI cannot upload 3D models. A Node that changes one, for example gives it bones or new textures, takes one that
  Higgsfield generated. If one of the user's own is in its Port, the Node says so by name and cannot generate. One that another program
  changed, or that was generated in another workspace, is refused when its turn comes, which takes no credits.
- Such a Model takes the address of the 3D model. The app asks Higgsfield for it before each Job. Whoever has it could open the file, so it
  is not kept and shown nowhere.
- If Higgsfield no longer knows a file, everything that Job is made from is uploaded again, because Higgsfield does not say which file
  it was. Then the Job is sent once more. If that is refused for the same reason, the Job has failed, and the Node says why.
- If a file cannot be uploaded, or the app quits meanwhile, the Job was never sent and takes no credits. The Node says so, and nothing
  is tried again before the user generates again.

## Agents

- HiggsFlow has its own MCP server. Everything the interface can change, Model groups included, is an Action, and every
  Action is a tool for Agents, except those marked as for the user only, because they decide what Agents may do or what became of an
  unclear Job. A test fails when another one is missing or badly described. See
  [ADR 0007](adr/0007-one-set-of-actions-for-people-and-agents.md).
- An Agent is refused with the sentence the user would see. It can send several Actions as one, and is then told which of them
  was refused. The answer to a change names its step, for undo (see [Undo](#undo)).
- The user connects an Agent on the "Connect an agent" screen: they name it and copy what is shown into Claude Code, Codex or
  another MCP client. Only the user can connect and remove Agents, so that is no Action.
- Each Agent has its own secret, which is shown once. HiggsFlow keeps only a fingerprint of it, in a file beside the database, so
  that restoring a backup does not bring back access that was taken away. The screen says when each Agent was last active, and
  removing one declines what it waits for and does not disturb the others. The name the user gave stands in the Activity, so no two are the same.
- Agents reach the app at `http://127.0.0.1:43569/mcp`, only from this computer and only while it is open. It refuses a missing or
  wrong secret, every website, and requests that were meant for another address. If another program uses the port, the app says so
  at the start and on the screen. It takes another port only when the user asks for that, because each Agent then has to be
  connected again.
- Agents can also read: the Projects and which one is open, the Board, one Node in full, the Models, the Model groups, the voices,
  prices, what is left of the Budget, what the Results look like, the Activity, and how a Run stands. What was only practice is marked,
  in place of the Credits it took.
  A large Board comes in a short form first, and whatever is long comes in parts, so that no answer is more than an Agent can take in.
- An Agent finds Models by kind and by words in their names. Those in the user's Model groups come first. Of one Model it reads the
  Ports, settings and rules, which are read from Higgsfield first if that was never done. It is told which mode HiggsFlow picks by
  itself, and what a Model needs that the app does not support.
- It finds [voices](#voices) by words in their names, with those used last first and those of the user marked. The list is read from
  Higgsfield again for that. Of a Model it learns whether it speaks with one of them.
- What a Run would take is asked for as for the button. If it is not known, the Agent gets no number but the reason, such as what
  the Node still needs or that the user is signed out, and what it wants to generate is refused. In the same way it asks what
  upscaling a Result or removing its background would take, with which Models it can be done and how large each makes it.
- Of the account of the user an Agent hears nothing: neither its name or email, nor the workspace, nor how many Credits are left. If
  too few are left for a Run, it is told only that. What is left of a Budget it can read.
- An Agent looks at one Result at a time and gets what it can judge:
  - A picture as an image, drawn as the user sees it on the Board. One with a side of more than 1568 pixels is made smaller.
  - A video as its length, whether there is sound with it, and up to six small frames spread evenly from its first to its last, each
    with the moment at which it begins. A video with fewer frames gives each of them once. The Agent can also ask for frames of one
    part, or for one moment, which it gets as large as a picture. A moment after the end shows the last frame.
  - A 3D model as its number of faces and four pictures: from its front, left, back and right, a little from above. The Agent can
    ask for any other view, as for [saving one](#looking-at-3d-models), and gets that larger. It is told if files are missing that
    the model names.
  - A sound as its length and, if it was generated, the text it was made from and the voice that speaks it.
- This changes nothing in the Project and does not appear in the Activity. Nothing is shown of a Result whose file is missing,
  damaged or of a kind the app cannot show, or that only stands for a 3D model. The Agent then gets the reason, never the place of a
  file. If a frame does not come although the video may be fine, the Agent is told to try again, and never gets another frame instead.
- It needs no window and does not slow the one of the user down: the app opens each Result in a page of its own that nobody sees,
  one at a time for all Agents together. What has not come after 45 seconds is given up, and so is what an Agent no longer waits for.
- An Agent can wait for the end of a Run, up to 45 seconds at a time, and is then told to ask again. It learns which Results came,
  and of each other one why it did not and what counts as paid for it: nothing if it was never sent or Higgsfield refused it, as for
  the Budget. It is also told what holds up a Result that Higgsfield may have made already, and which Job is unclear and waits for
  the user, so that it neither waits for that nor generates the same again. What the user has on Higgsfield it is not shown.
- The Activity comes newest first and page by page, for one Project or for the Model groups. Each change says its step, who did it,
  which Nodes it was about, and who undid or redid it since. An Agent sees its own changes as "you".
- The user sees the work as it happens: Nodes appear and fill in, and the Activity panel lists it (see [Activity](#activity)). A
  Node carries the name of the Agent that changed it last for a few seconds, and for as long as a Run goes on there that an
  Agent started, or an Agent asks the user about it.
- The view, the selection and the cursor stay with the user. They can choose to follow an Agent: then the view goes to what it
  changes, except while the user types in a Node or holds something, until they move the view themselves.
- The Agents at work stand at the top of the Board, from the first thing they ask for until a minute after the last, and for as
  long as they wait for the user. One that works in another Project than the open one is shown with the name of that Project,
  which one press opens. Following an Agent does not open another Project by itself, because `⌘Z` would then mean something else
  from one moment to the next.
- Which Agent is at work, its name on a Node, and following are neither saved nor Actions.
- **The user can stop an Agent** with one press: at the top of the Board where it stands while it works, in the list on the "Connect
  an agent" screen, or with `⌘K`. What it did can be undone (see [Undo](#undo)).
  - Everything it asks for is refused from then on, reading included, and what waits for an Approval is declined. If it is waiting
    for something, that ends at once. It is told that the user stopped it, and to wait until they say that it may go on.
  - An Action that is being saved at that moment is done completely, and any other is not done at all. Runs that began go on, because
    their Credits are spent. Other Agents notice nothing, not even another one of the same program.
  - It stays stopped until the user lets it continue, also after a restart. It then stands at the top of the Board for as long as it
    is stopped. This is kept with its access, beside the database, so that restoring a backup does not let it continue. If it
    cannot be saved, the Agent is stopped all the same and the user is told.
  - Letting it continue brings nothing back that was declined or given up. The Agent does not hear of it by itself, so HiggsFlow
    asks the user to tell it.
  - Stopping changes nothing in a Project, so it is no Action. No Agent can stop another one or let itself continue.
- **Credits need Approval**, and so does deleting a Project. What the user would be refused as well is refused at once. Everything
  else an Agent asks for in one go is one Approval, and nothing of it is done or saved before the user answers.
  - It appears above the Board with the Agent, the Nodes, the number of Results and all Credits together, and each of the Nodes
    carries the name of the Agent. A press on a Node leads to it, also in another Project. For upscaling a Result or removing its
    background it says that, with the name of the Result.
  - The Credits are what Higgsfield asks for these Runs at that moment. If it names none, or not enough Credits are left for all of
    them together, the Agent is refused with the reason and the user is not asked.
  - One press approves or declines. The user can write why not, and the Agent is told.
  - It never takes the focus, and no shortcut answers it. For a moment after one appears or goes, no press counts, because it was
    meant for what was there before.
  - If HiggsFlow is not in front, the Mac shows a notification. A click on it leads to the Nodes.
  - The Agent gets the id of the Approval at once and waits for the answer as long as it wants, 45 seconds at a time.
  - After the user approves, everything is checked again. If it takes more Credits by then, or something else would be generated,
    nothing is done and the user is asked anew, with the reason. Fewer Credits or a Node that was only moved change nothing.
    If too few Credits are left by then, nothing is sent and both are told.
  - The user can go on working while an Agent waits. What was changed on the Board since they were asked is never lost by approving: if
    one of the other changes of the Agent would overwrite or delete it, on whichever Node, nothing is done and the user is asked anew,
    with the names of these Nodes. Approving that is what puts the Agent's version in its place.
  - If nothing can be sent at that moment because of something the user can put right, such as being signed out, no chosen workspace,
    a missing CLI or no connection, the place that says how things stand with Higgsfield opens, as after Generate. The Approval goes on
    waiting and says why, so that one more press is enough once it is solved.
  - An Agent that asks for the same again gets the Approval that waits. If it asks for something else on one of the Nodes, that
    takes the place of what waited. The same goes for upscaling one Result, and for removing its background. These do not take the
    place of what waits for the Node. In the chat each conversation asks for itself: two of them can wait for the same Node, and
    stopping one declines nothing of the other.
  - An Agent cannot approve or decline. When the app closes, what waited is gone, and nothing of it was done.
- **A Budget** for the Project lets Agents generate without Approval until it is used up. Without one, each Run needs Approval.
  Deleting a Project always does.
  - It belongs to the Project, not to one Agent: all share it, the one of the chat too. So it holds for every message and conversation,
    and after a restart.
  - Only the user can set, change or end it, at any time: at the top of the window, from an Approval or in the menu of commands. It is
    an Action with an entry in the Activity, but cannot be undone, and there is no tool for it. Agents can read what is left.
  - What is left stands at the top of the window. A number the user sets counts from then on: Runs from before do not lower it. It
    never fills up by itself.
  - Whether a Run fits is decided at the moment it starts, for one Run after the other, so two Agents can never spend the same Credits.
    Runs that start together have to fit into it together.
  - A Run that does not fit needs Approval for all of its Credits and then does not lower the Budget. Nor does anything else the user
    approves. Once the Budget is used up, a free Run needs Approval as well.
  - A Run takes the Credits that were agreed for it, also for Jobs that still wait for their turn. Those of a Job go back once it is
    certain that Higgsfield did not take it: it was never sent, for whatever reason, or it was refused. Those of one that was taken,
    or may have been, do not, whatever became of it, and whatever the user answers about an unclear one.
  - What already waits for Approval goes on waiting when a Budget is set. If the Agent then generates on the same Node within the
    Budget, or does the same with the same Result, the older question is gone, so that nobody approves the same Run twice. The Agent
    is told that this was not the user.
  - Stopping an Agent changes nothing about it. A Run that began goes on and counts, and nothing is taken for one that did not begin.
- An Agent can also be talked to inside the app (see [Chat](#chat)). It is called "Claude Code (chat)" or "Codex (chat)" there, so
  that the Activity tells it apart from the same program in a terminal, and no Agent the user connects can have a name with that
  ending.

## Chat

- A panel beside the Board in which the user talks to an Agent. It runs the Claude Code or the Codex that is installed on the
  user's Mac, unmodified and with the sign-in it has. HiggsFlow never handles that account.
- If both are installed, the user chooses which one answers in a new conversation, and the one used last is suggested. The
  conversation stays with it, because no other program knows what was said. If that program is gone later, the messages stay
  readable, and the chat says how to install it again or begins a new conversation with the other one.
- The Agent there works on the Board like any other Agent, so what it does appears there at once and can be undone, and Credits
  need Approval or a Budget. Only what takes a path on the Mac is not offered to it: adding a file, and exporting or importing a Project. The
  user does that by hand.
- It reaches nothing but HiggsFlow. For each message it gets a secret of its own, which ends with the program. The secret is neither
  saved nor among the arguments of the program, which every other program on the Mac can see.
- The Nodes that are selected on the Board go along with a message, so the user can write "this one". They are shown above the
  field, and one that is taken out there is no longer selected. All of them go along: of very many, some only with their ids. With them the Agent is told which Project is open. That is apart
  from the words of the user, because the name of a Node may have been written by somebody else.
- What goes along is fixed when the message is sent, and shown below it. If the message is sent again and a Node is gone by then,
  the Agent is told that it was deleted.
- What the Agent does stands in the answer in short lines, in the words of undo. A press on one leads to its Nodes.
- "Undo changes" below an answer takes back everything the Agent did for that message, in all Projects and Model groups at once (see
  [Undoing a part](#undoing-a-part)).
  - One press is enough if all of it can be undone and is on the open Board. Otherwise a dialog first says what cannot be undone, and
    why, and what is in another Project or in the Model groups.
  - What was generated stays, whether the user approved it or a Budget covered it, and an Approval that still waits goes on waiting.
  - It is offered as long as something is left to undo, also after a restart and in an earlier conversation. After `⌘Z` has taken
    the undo back, it is offered again.
  - While the Agent works on the message, it is not offered: the user stops it first. After "Send again", what came from both tries
    belongs to the message.
- An Approval it asks for is in the answer as well as above the Board. It is one and the same, so either place answers it. What it
  generates without asking says "within the budget" in its line.
- The panel always says who pays for the answers, also before the first message: the user's Claude or ChatGPT plan, or a company that
  charges for each answer, for example because the program is signed in with an API key or set up with Amazon Bedrock. A plan is named
  only when the program or the settings of the Mac say so. Otherwise the panel says that HiggsFlow cannot tell. It never uses Credits.
- It also says what goes to Anthropic, OpenAI or the company in their place: the messages, the names of the open Project and of the
  selected Nodes, and what the Agent reads on the Boards, also pictures, frames of videos and views of 3D models.
- The answer appears while it is written, as formatted text. Claude Code writes it word by word, Codex sends each part when it is
  complete. An Agent may repeat what others wrote, so HTML in it is shown as the text it is, a picture becomes a link, and a link
  opens in the browser only when it is pressed. Nothing is loaded from elsewhere.
- The Board stays usable while the Agent works, and the next message can be written. It is sent when the user sends it, not by
  itself: while the Agent works, Enter leaves it in the field.
- Stop in the chat ends the program at once, and then gives up what it had asked for: what waits for an Approval is declined, and
  what is not saved yet is not done. From the press on it reaches HiggsFlow no more. What was under way then may be done or not, so its
  line says "cut off, look at the board". What it had written and done stays, and the conversation goes on with the next message, without
  letting the Agent continue first. An Agent in another conversation goes on. Stopping the Agent at the top of the Board ends all of
  its conversations. An answer that ends by itself leaves its Approvals waiting. Quitting ends the program as well, and nothing goes
  on by itself afterwards: the message says that it was interrupted.
- When it fails, the message says why and what to do, and "Send again" repeats it in its place. That covers a program that is
  not installed, not signed in, does not answer or breaks off, and a plan at its limit, with the time it ends if that is known.
  A message that was interrupted can be sent again too.
- The program works in an empty folder of the app and has none of its own tools, so it can neither read files nor start anything.
  It also ignores what the user has set up for it in a terminal, such as other servers.
  - Claude Code says at every start which tools and servers it has. If there is one nobody allowed, or the app cannot read what it says
    or it does something before, the app stops it before it does anything. So it does when a tool is used that is not one of HiggsFlow. The options were tried with one version, and with any other the panel says so.
  - Codex does not say which tools it has. So the app starts only the version whose tools it knows, with all of them switched off that
    have a switch, read-only and without a computer to work on. The one for changing files has no switch, but finds nothing to
    change. An older one has to be updated. A newer one is started only after the user allowed it, which holds until the app is
    closed. If Codex uses anything but the tools of HiggsFlow all the same, the app stops it.
  - What cannot be switched off in Codex stands beside the choice: its own tools are noticed only when they are used, and it always
    reads the user's instructions for it (`AGENTS.md` in its own folder). Rules an administrator has set for Codex hold here too.
- If Claude Code does not reach HiggsFlow, it still answers, and the panel says that it can only talk this time. Codex would not say
  so, so it does not answer then.
- Every Project has its own conversations, which are kept. The chat opens in the one used last. The user can begin a new one, and
  find an earlier one in a list by how its first message begins. A conversation without a message is not kept.
- One conversation does one message at a time, but the user can go on in another one meanwhile. The list says where an Agent
  still works.
- A conversation goes on in the program's own session. A program may keep those for a while only: Claude Code usually for 30 days.
  If it no longer knows one, it begins a new session with the message, and the chat says there that it does not remember the
  messages above. They stay readable, but are not sent to it again. The chat says the same when the first message was stopped or
  failed before the Agent had said anything, because then the program has kept nothing of it.
- A message is saved before it is sent. If that is not possible, it is not sent and the chat says why. The answer is saved about
  once a second while it is written, so a crash takes little of it, and the message then says that it was interrupted.
- Conversations are left out of a Project file, so that it can be shared. Deleting a Project ends the Agent that works there and
  removes its conversations from the app. Backups from before still have them, and what the program itself keeps of its session is
  not HiggsFlow's to delete.
- Sending a message is not an Action: it changes nothing in the Project. Conversations are not in the Activity and are not undone.
  Agents can neither read them nor write messages, so that one Agent cannot direct another.

## Results

- Keep turns a Result into an Asset, and so does putting it into a Port; Trash hides it and can be undone.
- Only Assets reach a Port. A Port for several files gets all of them, a Port for one gets the
  newest.
- Deleting a Node keeps its Assets and moves its undecided Results to the Trash.

### Upscaling and removing the background

- A picture or video can be made two or four times as large, or lose its background, without a Node for it. Both are in one dialog,
  opened from the Result on its Node, from the large view or with `⌘K`. Sounds and 3D models do not have it.
- Each button in the dialog shows its credits, and nothing is sent before it is pressed. If no price is known, it cannot be pressed
  and the dialog says why. Everything else is as for [any other Run](#generating): the price is asked for once more, the Run is saved
  before anything is sent, a file of the user's is uploaded only then, and unclear Jobs, failures and a restart are treated the same.
- The original stays as it is. The new Result appears beside it on the same Node, undecided and with its name, and remembers the
  original and the Model. The large view says so and leads to the original. If the original belongs to no Node, the new one is an
  Asset like it. If the Node was deleted meanwhile, it goes to the Trash.
- It counts as made from the same inputs as the original. So it is Outdated when the original is, and does not make a Node look up to
  date that is not.
- It does not matter what the Node holds by now, and the Node can generate meanwhile. Both things can be done with one Result at the
  same time, but not the same one twice, whoever asks for it. The card of the original says what goes on and what did not work, and
  the large view says it in full.
- For each of the two there is a short list of Models. The app takes the first one that Higgsfield offers and names a price for. The user can
  take another of the list, and reads why if there is no price for it. The list cannot be changed.
- For each size the dialog says what the Model makes, in pixels or in Higgsfield's word for it, such as "4k". One that the Model does
  not reach cannot be chosen, and the dialog says why. A Model that knows only a few sizes makes the smallest that is large enough. A
  video keeps its frames per second, between the 24 and 60 that Higgsfield takes.
- What cannot be done now says why: the file is missing or does not say how large it is, the Result is practice, the same is going
  on already, or something is in the way with Higgsfield, such as being signed out.
- Higgsfield names no price for making a video larger that it does not have. So a video of the user's can only be upscaled if it was
  sent there before, for example as an input of a Node.
- What is transparent stays so in the file, in stills, when it is saved elsewhere and when it is an input. Wherever the app shows the
  Result, grey squares are behind it, on which both black and white can be seen.

## Files

- Every picture, video, sound and 3D file is a normal file in `~/HiggsFlow/<project>/`, which any program can open.
  "Show in Finder" is on every Result that has one, and on the Project.
- The folder is made with the first file and named after the Project at that moment. It is not renamed with the
  Project, because other programs may use its files.
- A file is named after its Node, and one put straight into a Port after itself. Names already taken get a number.
- The user's own pictures, videos, sounds and 3D models are copied unchanged, so the originals are not needed any more. If the disk has
  no room for one, it is not copied. Copying ends when the user stops it or quits.
- One that is damaged is refused when the user adds it: the app first draws the whole picture or model, or opens the video or sound and
  plays its end. A video that lacks its end is refused for Agents too. A sound also has to be as long as its file says. Some MP3, AAC
  and Ogg files do not say it, and then a missing end is not noticed.
- A video that is fine but of a kind this Mac cannot play is added, because Higgsfield and other programs may take it. The same
  goes for a 3D model the app cannot show.
- A glTF or OBJ file often names others: its shape, what it is made of, pictures. When the user adds one, those beside it or in
  folders there are copied along. A picture that is not there is left out, and a glTF whose shape is missing or cut short is refused.
- A Result can be several files that belong together, such as a 3D model with its colours. They are kept in a folder of their
  own in the Project's folder, named after the Node, and one of them is the file that is shown. They keep the names they came
  with, because they refer to each other by them. Only a name that would lead elsewhere, be hidden or open as a program is
  changed. No file is left out.
- Of the files of a 3D model that was generated, the one the app shows best is shown: GLB, glTF, OBJ, PLY, STL, in this order. One that is
  compressed in a way the app cannot read comes after these, and formats that only other programs open come last. The Result is there
  only when all files are. If only files beside the model cannot be had, the model is kept without them, because it is paid for: its card
  says "Incomplete", and the large view and Agents hear what is missing.
- A whole file of a kind the app does not know is kept like such a sound, and never under an ending that runs something. A page, a text and
  pictures alone are no 3D model.
- A Model that changes a 3D model gets the file the user sees. If HiggsFlow cannot tell which one that is at Higgsfield, nothing is sent.
- A 3D model that comes as a ZIP archive is unpacked, because nothing could show it otherwise. Nothing is written outside the
  folder of the Result, whatever the archive says, and links in it are left out. One with more than 2000 files or 2 GB in it is refused.
- A generated file is downloaded as soon as it is ready, only over https and only from the address Higgsfield names. It gets its
  name when it is completely there, is on the disk, and is what it should be, which the app sees in the file itself. In a video it
  looks whether every part is there. A whole one that this Mac cannot play is kept like the user's own, because it is paid for.
- A picture or video in a form the app does not know is kept in the end, like such a sound, and its card says that HiggsFlow cannot show
  it. The app tries ten times first, because it could be a file that is not ready.
- A download that fails is repeated alone, of several files only the one that failed, after growing pauses of up to five minutes, and
  nothing is generated again. The app asks for the address each time and does not keep it. If the file itself is wrong ten times, which
  takes eight to nine minutes, the app gives up and says that it is on Higgsfield's site. The user or an Agent can have it fetched again. That
  sends nothing and takes no credits.
- The app never deletes or changes a file. Results in the Trash keep theirs. Only deleting a Project moves its folder, to
  the Trash of the Mac.
- A file that was moved or deleted in Finder is shown as missing on its Result, and Generate on a Node that needs it
  says so. It is found again when it is put back. The same goes for one of several files of a Result: which one is missing is
  named, and nothing else of the Result is shown until it is back.
- The Board shows a picture that is wider than 1024 pixels in that width, which looks the same there and lets a Board with hundreds of
  them open fast. The large view and Agents get the file itself. The small picture is made once, after everything else that is shown, and
  kept in the same cache as the still pictures of videos. Until then the file is shown. A picture that moves is always shown from its file.

## Watching videos

- A video shows a still picture, its first frame, until it is played, so a Board with many of them stays calm and fast. The
  picture is made once and kept in the app's own cache. It is not in the Project's folder, an export or a backup, and is made
  again when it is not there or the file has changed, for which the app looks when the user comes back to it. Those not used for 30 days
  are removed.
- A video plays on its Node or in the large view. Only one thing plays at a time: starting another one stops it.
- Opening the large view goes on where the Node was, playing or paused. Otherwise it waits for the user to press Play.
- The large view can pause, jump, go frame by frame, loop and switch the sound off. Its keys start nothing on the Board.
- From there the user goes from variant to variant, which are the Results of the same Node that are not in the Trash. While one
  plays, the next plays from its start. For pictures it works the same way.
- Where the user is in a video, loop and sound are only about looking. They are neither saved nor Actions.
- A video this Mac cannot play says so in place of its picture and offers "Show in Finder". The large view adds
  that it gives no frames. If it did not open for another reason, such as a graphics card that failed, the app tries three times,
  says the same, and looks again when the user opens it later. The next tries wait until all other pictures are made, also after a restart.

### Saving a frame

- The large view saves the frame that is shown as a picture, and the last frame with one press, wherever the user is. While the
  video plays, it stops at the frame that is saved.
- It is always the frame that was asked for. When the app cannot be certain, it says that the frame could not be read and saves
  nothing.
- The picture is a PNG in the full size of the video. It is an Asset of the Project right away and belongs to no Node: it can be
  put into a Port or on the Board like any other. It takes no Credits and can be undone.
- It remembers its video and the moment, which its large view shows. It stays when the video is gone.
- It has the colours the video was made with. A video that plays may look a little lighter or paler, because macOS and the
  browser inside the app adapt it to the screen. That is not saved: a clip that goes on from such a picture would become a
  little lighter each time.
- Agents save frames with the same Action. The app's window draws the picture, so it has to be open, but may be covered or
  minimised.

## Playing sounds

- The user can add MP3, M4A, AAC, WAV, FLAC and Ogg files. One that is fine but packed in a way the app cannot play, such as Apple
  Lossless, is added too. It says so and offers "Show in Finder".
- A sound shows its shape, which is how loud it is from its beginning to its end, and its length. The loudest moment is as high as
  the shape gets, so a quiet voice can be seen too. Of a sound longer than ten minutes only the length is shown, because all of it
  would have to be in the memory at once.
- What Higgsfield hands out as a sound is kept as it came, also in a form nobody can play, such as bare samples, because it is paid
  for. It says so like one of the user's. Only a file that did not come whole, a page or a picture is no Result, and is asked for again.
- Shape and length are worked out once and kept in the same cache as the still pictures of videos.
- Sounds play like videos, on the Node or in the large view, and share one player with them: a sound that starts stops a video,
  and the other way round. The part that was played is brighter.
- In the large view a click on the shape jumps to that place. The keys are those for videos, without the ones for frames.

## Looking at 3D models

- A Node shows a still picture of a 3D model, always from the same side. It is made once and kept in the same cache as those of
  videos. What was generated for practice stays a cube to turn.
- In the large view the user turns, moves and zooms the model with the mouse or the keys, and sees how many faces it has. It can
  be shown without its colours, to judge the shape alone.
- How the model is turned is only about looking. It is neither saved nor an Action, and opening it again starts from the same side.
- **Save view** saves what is seen as a picture of 1920 × 1080, without the controls. It is an Asset of the Project right away, can
  be put into a Port as a frame or reference, and belongs to no Node. This is an Action, so it can be undone, and an Agent can do
  it from any side without the user looking at the model. The window draws the picture, so it has to be open, but may be covered
  or minimised. The picture remembers its 3D model and the side, as a saved frame remembers its video.
- The app shows GLB and glTF, OBJ, STL and PLY. FBX and USDZ can be added too, but like models with compressed shapes or
  colours (Draco, meshopt, KTX2) they only say that HiggsFlow cannot show them, and offer "Show in Finder" and, where it helps, [Blender](#going-on-in-blender).
- Only the files of the model itself are loaded. If it asks for another one, from the web or from elsewhere on the Mac, it is
  shown without it, and the large view says that some of its files are missing.
- Animations are not played: a model stands as it is saved.

## Going on in Blender

- "Open in Blender" is on every 3D Result that Blender can import: GLB and glTF, OBJ, STL, PLY, FBX and USD, also those the app itself
  cannot show. What was generated for practice is no 3D model, so it is not offered there.
- One press starts Blender with an empty scene, set up as the user has it, and imports the model into it. The file of the Result stays
  as it is. Pictures beside the model are taken into the scene, because Blender would otherwise save what is painted on them over the
  originals. To bring the changed model back, the user saves it as a file and adds that.
- Every press starts a Blender of its own, so nothing happens to one that is open already. It stays open when HiggsFlow is closed.
- Without Blender the app says so, and the user can get it or show where it is. The model is then opened. "Show in Finder" works
  without it.
- When Blender cannot import a model, because the file is damaged or Blender is older than version 3.6, Blender closes again and the
  app says so.
- Like "Show in Finder" it is not an Action, because it changes nothing in the Project. So it is not in the Activity, and Agents
  cannot do it.

## Project files

- A Project is exported as one file, `<name>.higgsflow`, with its Board, texts, settings, Assets, Results, Runs, Trash and
  media. It does not hold the Activity, the conversations of the chat, the Model groups, the Budget, or anything about the user's
  account or Mac, except the names and ids of the [voices](#voices) chosen in it. The Jobs of its Runs and its files are in it
  without Higgsfield's ids for them.
- Opening a Project file in Finder imports it in the same way, also when that starts the app: it waits until the Projects are
  there. Several are imported one after the other, the last one stays open, and the app says which were refused.
- Importing always adds a new Project, also when the same file is imported twice, and opens it. It has no Budget. A Run that was still going on
  when it was exported is shown as interrupted. Its Jobs keep their Credits, but nobody sends them or asks for their Results.
- Everything in the file is checked first, because anybody may have made it. One that is damaged, or was saved by a newer
  version, is refused, and nothing of it stays. So is one with more than 300 different Models, or with a full text that is too
  long. A Project that an older version let get so can still be exported and deleted. Files from older versions still open.
- A file that is missing from the Project's folder does not stop the export. It is shown as missing after the import too.
- A Result of several files is exported with all of them, in a folder of their own as in the Project's folder.
- Exporting and importing are Actions, but cannot be undone. Exporting changes nothing in the Project, so it leaves no entry
  in the Activity. The user can go on working meanwhile. Quitting stops an export or import, and leaves nothing half done.

## Deleting a Project

- After the user confirmed once, an export is written into the Project's folder, the folder goes to the Trash of the Mac, and
  then the Project is removed. Importing that export brings the whole Project back. Everything else in the folder goes along.
  A Project that never had a file gets a folder for this.
- If the export or the move fails, for example because the disk has no room for a second copy of the media, the Project
  stays as it was and the app says why.
- Everything that is deleted is in the export, except the conversations of the chat, and the question says so. If the Project
  changes while it is written, it is written again, and after five times the app gives up and the Project stays. The user cannot
  change the Project meanwhile, but can work on others.
- A Project can be deleted while something is being generated in it. The question says that Results which have not arrived
  will be lost and that their Credits are used. After importing, such a Run is shown as interrupted.
- It is an Action with an entry in the Activity, but cannot be undone.
- When the app crashes on the way, the next start settles it by itself: if the folder is in the Trash already, the Project is
  removed too, otherwise it stays whole. The same goes for a removal that fails although the folder is in the Trash. Until the
  next start nothing in that Project can be changed, and Results that arrive for it are left out.
- Restoring a backup from before the deletion brings the Project back, but not its files: its Results are shown as missing.
  The export in the Trash of the Mac has them. No other Project ever gets the folder name of a deleted one, or its files could
  be taken for those of the Project that came back. The names are kept in `.trashed-folders` in the HiggsFlow folder.
- Another Project opens afterwards. The last one can be deleted as well: the app then offers a new Project or an import.

## Models

- The list, settings and rules are read from Higgsfield's CLI, so new Models need no release.
- The user's Model groups come first, then all Models, with a search over them. Groups are filled from the
  same full list.
- The app remembers the list and the description of every Model that was used, so the Board also works without a
  connection. Before the first answer from Higgsfield it knows a few samples.
- Descriptions are read four at a time, those an Action waits for first. Quitting waits for none of them: a chosen Model is
  saved without the format of its group, and a Link or Generate that needs the description is refused.
- A Node shows format, duration, resolution, variants, the voice and what its Model requires. Other settings are under "More settings".

## Voices

- A Node whose Model speaks shows one field for the voice, and the user chooses it by its name. Higgsfield asks for an id and a
  type, which the app sets together. Choosing is one Action.
- The list comes from Higgsfield's CLI and is searched like that of the Models. The up to five voices used last come first. Using one
  means choosing it or generating with it, in any Project, and undo does not change that. Voices the user cloned on Higgsfield
  say "mine".
- A Model that has a list of its own shows that one instead.
- The app remembers the voices, so their names are there without a connection. It reads them at start, after the user signed in or
  chose another workspace, and whenever the list is opened, because the user may just have cloned one.
- A voice that Higgsfield no longer lists is shown as missing, with its last name, and the Node cannot generate with it. It works
  again when Higgsfield lists it again. Until the voices were read once, nothing is said to be missing.
- Changing the Model keeps the voice, also while the new Model takes none. Where a Model can do without one, the user can go back
  to "No voice".
- If Higgsfield has an example of a voice, it can be played in the list, without choosing the voice. It stops when the list closes.
- A Model that speaks reads the full text aloud as it stands, so the empty text field asks for what the voice says.
- For a dialogue the app sends the whole text as one line with one voice.
- Voices belong to the user's account and to no Project. A Project file holds the id and the name of those chosen in it, so on
  another account a cloned one is shown as missing.

## The first start

- A new user is told in one sentence what HiggsFlow needs: Higgsfield's CLI and a subscription there. It also says that HiggsFlow
  is not made by Higgsfield, and so does the place where problems with Higgsfield are put right.
- The steps are the CLI, signing in, and the workspace. Only what is missing is shown, the first of it with what to do. A step goes
  by itself when it is done, and after the last one the Board is there. Whoever has everything already sees nothing of this.
- Each step is the same part that shows this problem later, under [Higgsfield](#higgsfield).
- The user can skip it and look at the example Project. A click beside it or Esc does not count as that.
- It never comes again once it was skipped or nothing was missing, also not when the user is signed out later. Pressing Generate, or
  "Set up Higgsfield" in the command menu or under Help, then leads to what is still missing.
- That it is over is remembered on this Mac, outside the database, so restoring a backup does not bring it back. If the app is quit
  in the middle, the next start goes on with what is missing by then.

## Higgsfield

- The top of the window says in a few words how things stand with Higgsfield: how many Models were read from it, or what is wrong.
  Pressing that, or "Set up Higgsfield" in the command menu or under Help in the menu of the Mac, opens the one place that says more
  and helps. Generate opens it too, when a problem listed there is why nothing was sent.
- It shows the first thing to put right, and the next one when that is done: no CLI, a version Higgsfield does not take any more,
  signed out, no workspace, no connection. What the app does not know is shown in Higgsfield's own words. The Board works meanwhile.
- A problem goes by itself when it is solved, wherever that was done: the app looks again when the user comes back to it, and every
  ten seconds while something is wrong. The Models are then read by themselves. Without a problem it looks at most once a minute.
- Beside it are the Credits left in the chosen workspace, and the place shows those of each workspace. They are as Higgsfield said
  when the app looked last, which it also does after each Job. While they are not known, no number is shown.
- Signing in starts the CLI's own sign-in, which opens the browser. The app never sees the password or the token, and drops what the
  CLI prints. It waits ten minutes at most, and the user can cancel.
- Higgsfield takes the Credits from the workspace the user chose. The CLI remembers it, so it also applies in the terminal, and one
  chosen there applies here. The app says so, and another one can be chosen at any time. If there is only one, the app chooses it
  and does not ask.
- Without the CLI the app shows the commands to install it, ready to copy, but does not install it. When the user comes back to the
  window, it looks for the CLI again and asks the shell anew.
- The app says when it was not tested with this version of the CLI, older or newer, and works with it all the same.
- Signing in and choosing a workspace change nothing in a Project. They are not Actions, and Agents cannot do them.

## Installed programs

- HiggsFlow starts programs that others made and the user installed: Higgsfield's CLI, Claude Code, Codex and Blender. It finds
  them by itself, also when it was opened from Finder and does not get the paths of the user's shell.
- It looks in the usual folders first. For a command that is not there it asks the user's shell for its folders, once, and
  gives up after ten seconds. For Blender it asks the Mac, which knows apps in any folder. Anybody can call an app Blender, so one that
  somebody else may have put there counts as not found: the app and the folders above it have to belong to the user or the system, and
  no other user may write to them. Neither does it start one from another disk by itself. The user can still choose any of them.
- "Installed programs" in the command menu shows where each one is. The user can choose another place, or have the app look again,
  which asks the shell anew. So does coming back to the window while it shows how to install Higgsfield's CLI.
- A place the user chose is remembered on this Mac, outside the database, so restoring a backup does not change it. When nothing is
  there any more, the app says so at start and does not start another one instead. It works again when the program is put back.
- Choosing a program is not an Action, and Agents cannot do it, because the app starts what is at that place.

## Keyboard

- Everything done often has a shortcut, and `⌘K` finds every command by name. `?` lists the shortcuts; the
  README has them too.
- Single letters work while no text is being typed, on any keyboard layout. A new Node starts with the cursor
  in its text; Esc leaves it.
- In the large view the keys are those of a video player, or turn a 3D model, and only `K`, `X` and Esc mean the same as on the Board.

## Saving

- Every change is an Action that the app checks, saves completely or not at all, and records with who did it.
  There is no Save button. An Action that is refused changes nothing and says why.
- When a change cannot be saved, the app says so. Nothing is changed while the disk is almost full (less than
  64 MB free), because the database could stop the whole app there.
- After a crash the app opens again by itself with every change it had confirmed. The user is not asked anything.
- The app makes a backup of its database at start, and at most once an hour while something changes. It keeps the last
  seven, in its own data folder. Work goes on meanwhile. The one from before the last upgrade of the data stays beside them, however
  many come after it.
- If the data does not open, the app says so and offers the newest backup that opens, with its date. Nothing is restored
  before the user agrees, and the damaged data is kept beside it under another name. If no backup opens, the app says
  where the data is and leaves it alone. It never starts with an empty database while there are backups.
- A backup holds the database only: Projects with their Boards, Results, settings and conversations, and Model groups. It does not
  hold the media in `~/HiggsFlow`, which restoring leaves alone: Results in the backup show their files if those are still
  there, a deleted file does not come back, and files added after the backup stay in their folder without a Result.
- Restoring a backup ends all Budgets, because it does not know what Agents spent since. The user sets them again.
- A Job that still waited when the backup was made may have been sent and paid for since. So it is unclear afterwards, and the user is
  asked about it. How long it had waited is not known, so the app says that looking around the time of Generate may not find it.
- A newer version of the app makes a backup before it changes the form of the data. If that change fails, the data stays
  as it was, and the earlier version still opens it.
- One copy of the app runs at a time, whether it is the installed one or one started from its source. Starting it again brings
  the open window forward, and a Project file opened with the second copy is imported there. If the copies cannot reach each other,
  the second one says that HiggsFlow is open already, and ends.
- Text is saved after a short pause, on leaving the field, before the next Action and before the window closes, not letter
  by letter. A change arriving from elsewhere does not replace what the user is typing. Text that could not be saved stays
  in its field and is tried again.
- Moving Nodes is one Action when they are let go, and does not come undone by a change arriving meanwhile.
- The window only shows a copy of what is saved. A change appears on the Board once it is saved, whoever made it.
- Why an Action was refused is shown on the Node it was about, otherwise above the Board.
- If a Project cannot be drawn, the app says so in place of its Board. The user can try again, open another Project or
  delete this one.
- Selection, zoom, open panels and dialogs, and searching are not saved. The app opens on the Project used last.
- The example Project is made on the very first start only.
- Several Actions can be sent as one, which succeeds or fails as a whole and is one entry in the Activity. They all
  belong to one Project, because `⌘Z` goes through one Project at a time.
- An Action that asks for what is already so is accepted, but leaves no entry.
- Projects and Model groups made in the prototype are brought in once, all or nothing, when the app starts, and its own
  storage is left as it is. If that fails, the app says so and tries again at the next start. It cannot be undone.
  What was already made in this version stays. The prototype's example and default Model groups are brought in only if
  the user changed them. They take the place of those here, or are added beside them if the user changed those too. A
  default group that was deleted in the prototype is removed here as well, unless the user changed it here.

## Activity

- The Activity panel lists what was done in the open Project, newest first, and says who did it and when. What was undone stays in
  the list, crossed out, with who undid it. Older entries come page by page.
- Changes to Model groups belong to no Project, so the panel shows them apart.
- Pressing an entry selects the Nodes it changed and brings them into view. When only a Link, a Port or a Result was changed,
  these are the Nodes it is on. An entry whose Nodes are all gone leads nowhere.
- The button on an entry undoes it although others came later (see [Undoing a part](#undoing-a-part)).
- The list follows what happens while it is open, also when an entry changes: by undo, by redo, or by more typing in the same field.

## The app on the Mac

- HiggsFlow is one app for Macs with Apple silicon, which can be moved to any folder. The user's data is not in it, so removing
  the app leaves the Projects and files, and installing it again finds them.
- It is downloaded from the GitHub Releases as a disk image, whose name and description say that it is for Apple silicon. It is signed
  with the developer's certificate and notarised by Apple, so the Mac opens it without a warning.
- It cannot use the camera, the microphone or the place of the Mac, and does not ask for them.
- The data is in `~/Library/Application Support/higgsflow`, where it was before there was an app to install, and the app started
  from its source uses the same folder. So both show the same Projects, Model groups, backups and connected Agents.
- Finder shows Project files as "HiggsFlow Project" and opens them with the app.
- The icon is two Nodes with the Link between them.

## Updates

- The app asks GitHub at start and once a day which version is the newest. When there is a newer one, a few words at the end of
  the sidebar say so. Nothing else happens until the user presses them: they open a dialog with what is new, as the release at GitHub
  tells it.
- "Version and updates" is in the command menu, and under Help in the menu of the Mac, so it is there without a Project and when the
  data does not open. It shows which version runs. There the user looks by hand, and switches off that the app looks by itself. It
  remembers that on this Mac, outside the database.
- Without a connection nothing is said, and the app tries again an hour later. Only a user who looks by hand is told that no answer came.
- A request says nothing but which file it wants: the name "HiggsFlow", without a version, and no word about the user, the Mac or its
  language. No cookie is kept. GitHub sees the address in the internet, as it does with every download.
- What is new comes from outside, so it is shown as the chat shows what an Agent wrote: as text with a few formats. HTML stays text,
  pictures are links, and a link opens in the browser.
- "Download and install" gets the new version in the background, which the user can cancel. A download that broke off begins anew the
  next time. Then its size and hash are compared with what the release says, and its signature with the one of the running app. What
  is damaged, from another developer or older is refused with a sentence, nothing of it is kept, and the present version goes on.
- A version that needs a newer macOS than the Mac has is refused before anything is downloaded, because it would not open.
- The new version takes the place of the old one when the user quits, or at once with "Restart now". Quitting is as always. A restart
  waits until exports and imports are done, everything asked for is saved and Higgsfield has every Job that was being sent. The window
  stays open meanwhile, and the user can call it off. Jobs that Higgsfield has go on there, and their Results arrive after the restart.
- From the press on no other Job is sent, unless the user calls the restart off. Those that still wait for their turn are then not sent
  any more, exactly as after quitting, and the dialog says so before the press. The same goes for those whose files are being
  uploaded: a restart does not wait for that.
- If the Mac cannot put the new version in its place, the old one stays there and opens as before. Where only an administrator may
  change the app, the Mac asks for one. An app that was never moved out of its disk image or the downloads cannot be replaced, and
  says so before it downloads anything.
- A copy made from the source, with `npm start` or `npm run pack`, has no certificate that a new version could be compared with. It
  never asks GitHub, and the dialog says why.
- The app offers no way back to an earlier version. What the data was like before the upgrade is in the backup that stays.
- This is not for Agents: they cannot look, install or restart.

## Undo

- `⌘Z` takes back the newest change of the open Project, whoever made it, and `⇧⌘Z` brings it back, also after a restart.
  Both work from the rows the Activity keeps, and make no entries of their own. After something new is done, what was
  undone can no longer be redone; the Activity still lists it. An entry says who undid and redid it, and when.
- Generating, upscaling, removing a background, what becomes of Jobs, what the user says about an unclear one, fetching again,
  arriving Results, setting a Budget, and creating, importing or deleting a Project are passed over. Of Actions sent as one with Generate, undo takes back what they changed on the Board. The Run
  and its Results stay, and redo does not generate again. Generating alone does not end what can be redone.
- Undo never removes a generated Result. When it takes a Node away, the rule for deleting one applies: undecided Results
  go to the Trash. Redo brings them back.
- Model groups belong to no Project. While their panel is open, `⌘Z` takes back the newest change of the Board or the
  groups, whichever came last; otherwise only of the Board.
- Changes to the same field by the same actor, each within a minute of the last, are one change. With the cursor in a
  text field, `⌘Z` undoes the typing as in any Mac app; after leaving the field, all of it at once.
- The Nodes that undo changed are selected and brought into view. `⌘K` and the list of shortcuts name what comes next,
  such as "Undo: delete Anna".
- If an Agent changed something in the moment before the user pressed `⌘Z`, the app names that change instead of undoing
  it. An undo or redo that would overwrite a later change or break the Board's rules is refused and changes nothing. That can
  only happen when the later change is one that undo passes over. The refused step is passed over from then on, so that the
  next `⌘Z` goes on with the one before it.
- Undoing what came from a message can reach several Projects. It has an entry in each, and `⌘Z` takes all of them back together
  wherever it comes next. A Project in which something else was done since stays as it is, and the app says so.
- An Agent has to name the step it wants undone or redone, because it does not see on the screen which one is next. Undo still
  goes backwards: if another step came after the one it names, whoever made that, nothing is undone and the Agent is told which
  one it is.

### Undoing a part

- From the Activity the user undoes one entry although others came later, or everything one Agent did from that entry on. From the
  chat they undo everything that came from one message, in whichever Project it was. What the user and other Agents did stays.
- A dialog first shows what will be undone and what cannot be, because something was built on it, with the reason: who did what
  later, by the names of the Nodes. Nothing is undone before the user agrees.
- What stays is never overwritten. So an entry cannot be undone if a later change that stays wrote the same value again, needs what
  the entry added, or leaves no room for what would come back: a Port that is taken by now, a Link that would make a loop, a text
  that would be too long. Settings and a voice go with the Model they were chosen for. Otherwise each field and each setting is a
  value of its own, so a new text of a Node does not keep its old name from coming back. An entry is undone completely or not at all.
- A generated Result stays, and so does the Node it is on. Generating is not undone either, because its Credits are spent.
- When something else would be undone by the time the user agrees, because an Agent went on working, nothing is, in no Project, and
  the dialog shows what would happen now.
- What an Agent undid or redid for a message came from it too. So undoing the message does again what the Agent undid.
- It is one change with an entry of its own, such as "Take back 5 changes by Codex". So `⌘Z` takes it back, and it can be undone from
  the Activity as well. What it undid counts as undone: it is crossed out, and `⌘Z` passes over it. If it reached several Projects,
  each has its entry, which tells how much was taken back elsewhere, and together they are one change.
- Creating a Project cannot be undone in this way either: it is deleted instead.
- Only the user can do this, because it goes past what others did since. An Agent takes back its steps one after the other.

## Error notes

- What goes wrong in the app is written into one file, `HiggsFlow errors.txt`, in the app's own folder. "Show error notes in Finder"
  shows it, so that the user can send it to somebody. It is in the command menu, and under Help in the menu of the Mac, which is
  also there when the data does not open. HiggsFlow itself sends it to nobody.
- A note says when it was and in which version, what the app was doing, and of the error its kind, its code, what caused it and
  where in the app it happened. The message of an error is left out, because it can hold a prompt, a secret, the name of a Project
  or the output of a program. The top of the file says so.
- An Action that is refused because the user or an Agent has to do something else is not an error, and is not noted.
- The file has at most 256 KB. When it is full, the older half goes. The same error is noted once in ten minutes, with how often it
  came back.
- When the disk is full, nothing is noted, and nothing else fails because of that.

## Look

Comfy's nodes with T3 Code's calm: near-black surfaces, thin borders, system font. Colour is used only
for kinds, problems and the main action. Panels open when asked for, one at a time. The chat stays usable beside a Result that is
shown large.
