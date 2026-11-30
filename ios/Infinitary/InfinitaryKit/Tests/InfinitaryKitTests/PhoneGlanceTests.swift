import Foundation
import Testing
@testable import InfinitaryKit

/// INF-7417, piece 1 of INF-7404's approved plan: the Home Screen widget's record, which slot it draws from, and where
/// its taps lead. The board is the one the desktop records for the project filter (PhoneProjectFocus.generated.json),
/// so the widget's counts are read against the counts that fixture's own test owns.
struct PhoneGlanceTests {
    private struct Fixture: Decodable {
        let board: PhoneBoard
        let pills: Pills
        let cards: [PhoneCard]
    }
    private struct Pills: Decodable { let waiting: Int; let working: Int }

    private func fixtureURL() throws -> URL {
        try #require(Bundle.module.url(forResource: "PhoneProjectFocus.generated", withExtension: "json", subdirectory: "Fixtures"))
    }

    private func fixture() throws -> Fixture {
        try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: fixtureURL()))
    }

    private let mac = PhoneGlance.Computer(pin: "9f2c41d0", name: "Studio")

    private func card(_ json: String) throws -> PhoneCard {
        try JSONDecoder().decode(PhoneCard.self, from: Data(json.utf8))
    }

    private func glance(_ computer: PhoneGlance.Computer?, at: Double, waiting: Int = 1) -> PhoneGlance {
        PhoneGlance(computer: computer, at: at, waiting: waiting, working: 0, open: 1,
                    cards: [.init(id: "card-1", task: "t-1", key: "INF-1", title: "Answer the harbour master", ask: .note, project: "Infinitary")],
                    tasks: [], colors: nil)
    }

    // The plan's record: the counts match the app's (the Filter's totals), the cards are Home's stack in order, and the
    // working tasks are the ones those counts call working.
    @Test func theRecordHoldsWhatHomeShows() throws {
        let home = try fixture()
        let record = PhoneGlance.of(computer: mac, board: home.board, stack: home.cards, at: Date(timeIntervalSince1970: 1_793_984_400),
                                    colors: nil)
        #expect(record.computer == mac)
        #expect(record.at == 1_793_984_400)
        #expect(record.waiting == home.pills.waiting)
        #expect(record.working == home.pills.working)
        // Four tasks wait, but Home holds seven cards open: "+N more" counts the cards, not the tasks.
        #expect(record.open == 7)
        #expect(record.cards == [
            .init(id: "card-1", task: "t-1", key: "INF-1", title: "Answer the harbour master", ask: .note, project: "Infinitary"),
            .init(id: "card-5", task: "t-5", key: "HAR-5", title: "Relight the lamp", ask: .note, project: "Harbour"),
            .init(id: "card-fm", task: nil, key: nil, title: "First mate's note", ask: .note, project: nil),
            .init(id: "card-6", task: "t-6", key: "HAR-6", title: "Ring the bell", ask: .note, project: "Harbour"),
        ])
        // Every task here was last written at the same moment, so the board's order holds.
        #expect(record.tasks == [
            .init(id: "t-2", key: "INF-2", title: "Port the row's word"),
            .init(id: "t-3", key: "INF-3", title: "Rebuild the pier"),
            .init(id: "t-4", key: "INF-4", title: "Sink the piles"),
        ])
    }

    /// The fixture's board with each named task's fields replaced.
    private func fixture(changing changes: [String: [String: Any]]) throws -> Fixture {
        var json = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: fixtureURL())) as? [String: Any])
        var board = try #require(json["board"] as? [String: Any])
        var tasks = try #require(board["tasks"] as? [[String: Any]])
        for i in tasks.indices { for (field, value) in changes[tasks[i]["id"] as? String ?? ""] ?? [:] { tasks[i][field] = value } }
        board["tasks"] = tasks; json["board"] = board
        return try JSONDecoder().decode(Fixture.self, from: JSONSerialization.data(withJSONObject: json))
    }

    // INF-7417's live proof: Home keeps a card that was answered or that its author ended until it is put aside, but the
    // widget names only cards that still wait, and counts only those under "+N more".
    @Test func anAnsweredOrEndedCardIsLeftOut() throws {
        let home = try fixture()
        let changes: [String: (String, PhoneJSON)] = [
            "card-1": ("ending", .object(["how": .string("chose"), "label": .string("Apply"), "actionId": .string("apply")])),
            "card-5": ("ended", .object(["line": .string("Its crewmate ended this card: done."), "at": .number(1_793_984_400_000)])),
        ]
        let stack = try home.cards.map { card -> PhoneCard in
            guard let (field, value) = changes[card.id] else { return card }
            guard case .object(var fields) = card.value else { throw CocoaError(.coderInvalidValue) }
            fields[field] = value
            return try PhoneCard(.object(fields))
        }
        let record = PhoneGlance.of(computer: mac, board: home.board, stack: stack, at: Date(timeIntervalSince1970: 1), colors: nil)
        #expect(record.cards.map(\.id) == ["card-fm", "card-6", "card-7", "card-8"])
        #expect(record.open == 5)
    }

    // The plan's working tasks are the most recently written first; the board's order breaks only a tie.
    @Test func theNewestWorkingTasksComeFirst() throws {
        let home = try fixture(changing: ["t-7": ["updatedAt": 1_793_984_400_000], "t-3": ["updatedAt": 1_793_984_390_000]])
        let record = PhoneGlance.of(computer: mac, board: home.board, stack: home.cards, at: Date(timeIntervalSince1970: 1), colors: nil)
        #expect(record.tasks.map(\.id) == ["t-7", "t-3", "t-2"])
    }

    // The fixture waits on four tasks and works four, so one task closed tells the waiting total from the working one.
    @Test func theCountsAreWaitingThenWorking() throws {
        let home = try fixture(changing: ["t-7": ["status": "done", "closedAt": 1_793_984_400_000]])
        let record = PhoneGlance.of(computer: mac, board: home.board, stack: home.cards, at: Date(timeIntervalSince1970: 1), colors: nil)
        #expect(record.waiting == 4)
        #expect(record.working == 3)
    }

    // The widget words what a card asks: a merge, a decision among buttons, or a note to read.
    @Test func aCardSaysWhatItAsks() throws {
        let merge = try card(#"{"id":"c-m","title":"Merge the pier","author":"crewmate","body":"<p>Ready.</p>","actions":[{"id":"merge","label":"Merge","effect":{"kind":"merge","after":"close"}}]}"#)
        let decision = try card(#"{"id":"c-d","title":"Pick a lamp","author":"crewmate","body":"<p>Which one?</p>","actions":[{"id":"red","label":"Red"},{"id":"green","label":"Green"}]}"#)
        let note = try card(#"{"id":"c-n","title":"Read it","author":"firstmate","body":"<p>Read it.</p>","actions":[]}"#)
        #expect(PhoneGlance.ask(merge) == .merge)
        #expect(PhoneGlance.ask(decision) == .decision)
        #expect(PhoneGlance.ask(note) == .note)
    }

    // The plan's limits: up to four cards and three working tasks.
    @Test func theRecordKeepsFourCardsAndThreeTasks() {
        let cards = (1...6).map { PhoneGlance.Card(id: "c-\($0)", task: nil, key: nil, title: "Card \($0)", ask: .note, project: nil) }
        let tasks = (1...5).map { PhoneGlance.Task(id: "t-\($0)", key: "INF-\($0)", title: "Task \($0)") }
        let record = PhoneGlance(computer: mac, at: 1, waiting: 6, working: 5, open: 6, cards: cards, tasks: tasks, colors: nil)
        #expect(record.cards.map(\.id) == ["c-1", "c-2", "c-3", "c-4"])
        #expect(record.tasks.map(\.id) == ["t-1", "t-2", "t-3"])
        #expect(record.waiting == 6)
        #expect(record.working == 5)
    }

    // The record's bytes in the Keychain: JSON of version 1, which a reader of another version draws as none.
    @Test func theRecordIsReadOnlyAtItsOwnVersion() throws {
        let record = glance(mac, at: 1_793_984_400)
        let bytes = try PhoneGlanceCoding.encode(record)
        let fields = try #require(JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        #expect(Set(fields.keys) == ["v", "computer", "at", "waiting", "working", "open", "cards", "tasks"])
        #expect(fields["v"] as? Int == 1)
        #expect(PhoneGlanceCoding.decode(bytes) == record)
        let later = #"{"v":2,"at":1,"waiting":0,"working":0,"open":0,"cards":[],"tasks":[]}"#
        #expect(PhoneGlanceCoding.decode(Data(later.utf8)) == nil)
        #expect(PhoneGlanceCoding.decode(Data("not a record".utf8)) == nil)
    }

    // The plan's two slots: the app's names the computer shown; a push record counts only for that computer and only when
    // newer, and it never changes the theme.
    @Test func theWidgetDrawsTheNewerSlotForTheComputerShown() {
        let shade = PhoneGlance.Colors.shipped
        var app = glance(mac, at: 100); app.colors = shade
        let newer = glance(mac, at: 200, waiting: 3)
        let older = glance(mac, at: 50, waiting: 3)
        let elsewhere = glance(.init(pin: "41aa07e3", name: "Laptop"), at: 300, waiting: 3)

        #expect(PhoneGlance.shown(app: nil, push: newer) == nil)
        #expect(PhoneGlance.shown(app: app, push: nil) == app)
        let drawn = PhoneGlance.shown(app: app, push: newer)
        #expect(drawn?.waiting == 3)
        #expect(drawn?.at == 200)
        #expect(drawn?.colors == shade)
        #expect(PhoneGlance.shown(app: app, push: older) == app)
        #expect(PhoneGlance.shown(app: app, push: elsewhere) == app)
        // Once the phone left its computer, a push kept for it draws nothing.
        let left = PhoneGlance.none(at: 400, colors: nil)
        #expect(PhoneGlance.shown(app: left, push: glance(mac, at: 500))?.computer == nil)
    }

    // The plan's links carry ids only and open the card, the task, Home ready to type, or Home.
    @Test func theLinksCarryIdsOnly() {
        #expect(PhoneGlanceLink.card(id: "card-1", computer: "9f2c41d0").url.absoluteString == "infinitary://open/card/card-1?computer=9f2c41d0")
        #expect(PhoneGlanceLink.task(id: "t-2", computer: "9f2c41d0").url.absoluteString == "infinitary://open/task/t-2?computer=9f2c41d0")
        #expect(PhoneGlanceLink.message.url.absoluteString == "infinitary://open/message")
        #expect(PhoneGlanceLink.home.url.absoluteString == "infinitary://open/home")
        for link: PhoneGlanceLink in [.card(id: "a/b?c d", computer: "9f2c41d0"), .task(id: "t-2", computer: "9f2c41d0"), .message, .home] {
            #expect(PhoneGlanceLink(link.url) == link, "\(link.url)")
        }
    }

    @Test func otherLinksAreNotTheWidgets() throws {
        for text in ["infinitary://join?pin=9f2c41d0", "infinitary://open/card/card-1", "infinitary://open/card?computer=9f2c41d0",
                     "infinitary://open/card/a/b?computer=9f2c41d0", "infinitary://open/settings", "https://open/home",
                     "infinitary://elsewhere/home"] {
            #expect(PhoneGlanceLink(try #require(URL(string: text))) == nil, "\(text)")
        }
    }
}
