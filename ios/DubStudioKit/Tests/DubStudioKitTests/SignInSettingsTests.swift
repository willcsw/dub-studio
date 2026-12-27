import Foundation
import Testing
@testable import DubStudioKit

@MainActor
final class Box { var tokens: [String] = []; var signedOut = 0 }

@Suite @MainActor struct SignInModelTests {
    func make(_ api: FakeAPI, box: Box = Box()) -> SignInModel {
        SignInModel(api: api) { box.tokens.append($0) }
    }

    @Test func fiveDigitsMakeNoRequest() async {
        let api = FakeAPI()
        let m = make(api)
        m.email = "a@b.test"
        m.code = "12345"
        await m.submitIfComplete()
        #expect(api.state.verifyCalls.isEmpty)
    }

    @Test func sixDigitsCallVerifyAndSignIn() async {
        let api = FakeAPI()
        let box = Box()
        let m = make(api, box: box)
        m.email = "a@b.test"
        m.code = "123456"
        await m.submitIfComplete()
        #expect(api.state.verifyCalls.count == 1)
        #expect(api.state.verifyCalls[0].email == "a@b.test" && api.state.verifyCalls[0].code == "123456")
        #expect(box.tokens == ["tok"])
    }

    @Test func codeKeepsOnlySixDigits() {
        let m = make(FakeAPI())
        m.code = "12 34-56789"
        #expect(m.code == "123456")
    }

    @Test func tooManyWrongCodesShowsServerMessage() async {
        let api = FakeAPI()
        api.verifyResult = .failure(APIError.server(status: 429, message: "Too many wrong codes. Try again in 15 minutes."))
        let m = make(api)
        m.email = "a@b.test"
        m.code = "123456"
        await m.submitIfComplete()
        #expect(m.errorMessage == "Too many wrong codes. Try again in 15 minutes.")
        #expect(m.code == "")
    }

    @Test func sendCodeMovesToCodeStepWithNotice() async {
        let api = FakeAPI()
        let m = make(api)
        m.email = "  A@B.test "
        await m.sendCode()
        #expect(api.state.startedEmails == ["A@B.test"])
        #expect(m.step == .code)
        #expect(m.notice == "Check your email for a 6-digit code")
    }

    @Test func sendCodeFailureStaysOnEmail() async {
        let api = FakeAPI()
        api.startResult = .failure(APIError.server(status: 400, message: "Enter a valid email."))
        let m = make(api)
        m.email = "x"
        await m.sendCode()
        #expect(m.step == .email)
        #expect(m.errorMessage == "Enter a valid email.")
    }

    @Test func unauthorizedAfterVerifyIsNotSessionEnded() async {
        let api = FakeAPI()
        let m = SignInModel(api: api) { _ in throw APIError.unauthorized }
        m.email = "a@b.test"
        m.code = "123456"
        await m.submitIfComplete()
        #expect(m.errorMessage != APIError.sessionEndedMessage)
        #expect(m.errorMessage != nil)
    }
}

@Suite @MainActor struct SettingsModelTests {
    @Test func deleteEnabledOnlyForExactDELETE() {
        let m = SettingsModel(me: Me(memberId: "m", email: "a@b.test", name: "Ann", role: "member"),
                              api: FakeAPI(), signOut: { _ in })
        for text in ["", "delete", "DELET", "DELETE ", "DELETE"] {
            m.deleteConfirmation = text
            #expect(m.canDelete == (text == "DELETE"), "text: \(text)")
        }
    }

    @Test func deleteRefusedWithoutConfirmation() async {
        let api = FakeAPI()
        let m = SettingsModel(me: Me(memberId: nil, email: nil, name: "Ann", role: "member"), api: api, signOut: { _ in })
        await m.deleteAccount()
        #expect(api.state.deleteCalls == 0)
    }

    @Test func conflictMessageShownVerbatim() async {
        let api = FakeAPI()
        let msg = "You're the only admin. Make someone else an admin before deleting your account."
        api.deleteResult = .failure(APIError.server(status: 409, message: msg))
        let m = SettingsModel(me: Me(memberId: nil, email: nil, name: "Ann", role: "admin"), api: api, signOut: { _ in })
        m.deleteConfirmation = "DELETE"
        await m.deleteAccount()
        #expect(m.deleteError == msg)
    }

    @Test func successSignsOut() async {
        let api = FakeAPI()
        let box = Box()
        let m = SettingsModel(me: Me(memberId: nil, email: nil, name: "Ann", role: "member"), api: api,
                              signOut: { _ in box.signedOut += 1 })
        m.deleteConfirmation = "DELETE"
        await m.deleteAccount()
        #expect(api.state.deleteCalls == 1 && box.signedOut == 1)
    }
}

@Suite struct AppVersionTests {
    @Test func compares() {
        #expect(AppVersion.isOlder("1.0", than: "1.1"))
        #expect(AppVersion.isOlder("1.9", than: "1.10"))
        #expect(!AppVersion.isOlder("1.0", than: "1.0.0"))
        #expect(!AppVersion.isOlder("2.0", than: "1.9.9"))
        #expect(!AppVersion.isOlder("1.0", than: "garbage"))
    }
}
