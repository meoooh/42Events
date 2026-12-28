import SwiftUI

struct BuildLabel: View {
    private static let label: String = {
        let bundle = Bundle.main
        let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        guard let url = bundle.url(forResource: "revision", withExtension: "txt"),
              let revision = try? String(contentsOf: url, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
              !revision.isEmpty else { return version }
        return "\(version) (\(revision))"
    }()

    var body: some View {
        Text(verbatim: Self.label)
            .font(.system(.caption, design: .monospaced))
            .foregroundStyle(.secondary)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity)
            .accessibilityLabel("Version \(Self.label)")
            .accessibilityIdentifier("buildVersion")
    }
}
