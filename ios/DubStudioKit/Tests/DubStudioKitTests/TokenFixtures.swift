import Foundation

enum TokenFixture {
    /// A real `createToken` output from the local test env, minted 2026-12-27 with
    /// `npx -y -p node@22 node --import tsx scripts/mint-token.ts test-member@dubstudio.test`.
    /// Payload: `{"v":2,"memberId":"f39868bb-…","exp":1800935103194}` (exp in milliseconds).
    static let real =
        "eyJ2IjoyLCJtZW1iZXJJZCI6ImYzOTg2OGJiLTNlYzQtNGQ5Ni04NTZkLTJjNzY5ZDU2YmM2ZiIsImV4cCI6MTgwMDkzNTEwMzE5NH0.KliBDAVydPbjveYtBOAtAmY8IG10tehfG26Ej4t1YI8"
    static let realExpMs: Double = 1_800_935_103_194

    /// Same shape as `createToken` (base64url JSON `{v:2, memberId, exp}` + "." + signature),
    /// with a controlled `exp` and a dummy signature.
    static func make(exp: Date, memberId: String = "m1") -> String {
        let ms = Int64((exp.timeIntervalSince1970 * 1000).rounded())
        let json = #"{"v":2,"memberId":"\#(memberId)","exp":\#(ms)}"#
        let payload = Data(json.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        return "\(payload).dummy-signature"
    }
}
