import Testing
@testable import DubStudioKit

@Suite struct MentionsTests {
    // mentions.test.ts: "a mention token round-trips"
    @Test func mentionTokenRoundTrips() {
        let t = mentionToken(name: "Lena K", id: "abc-1")
        #expect(t == "@[Lena K](member:abc-1)")
        #expect(mentionIds("hi \(t) and \(t)") == ["abc-1"])
    }

    // "names can't break the token format"
    @Test func namesCantBreakTokenFormat() {
        #expect(mentionToken(name: "a]b(c)", id: "x") == "@[abc](member:x)")
    }

    // "a body splits into text and mention parts for display"
    @Test func bodySplitsIntoTextAndMentionParts() {
        #expect(splitBody("hey @[Lena](member:1)!") == [
            .text("hey "), .mention(id: "1", name: "Lena"), .text("!"),
        ])
        #expect(splitBody("no mentions") == [.text("no mentions")])
    }

    // "the comment box shows @Name; saving turns picked names into tokens"
    @Test func toStoredAndFromStored() {
        let picked = [MentionRef(id: "1", name: "Lena"), MentionRef(id: "2", name: "Ivan Petrov")]
        #expect(toStored("ask @Ivan Petrov and @Lena, not @Bob", picked: picked)
            == "ask @[Ivan Petrov](member:2) and @[Lena](member:1), not @Bob")
        let r = fromStored("hi @[Lena](member:1)")
        #expect(r.text == "hi @Lena")
        #expect(r.picked == [MentionRef(id: "1", name: "Lena")])
    }

    // Extra: emoji (non-BMP) text around mentions survives splitting
    @Test func splitBodyKeepsNonBMPText() {
        #expect(splitBody("😀 @[Lena](member:1)") == [.text("😀 "), .mention(id: "1", name: "Lena")])
        #expect(splitBody("") == [.text("")])
    }
}
