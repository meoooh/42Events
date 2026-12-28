import SafariServices
import SwiftUI

@main
struct GuideApp: App {
    var body: some Scene {
        WindowGroup {
            NavigationStack {
                GuideView()
            }
            .tint(Color(uiColor: UIColor { traits in
                traits.userInterfaceStyle == .dark
                    ? UIColor(red: 0.40, green: 0.86, blue: 0.80, alpha: 1)
                    : UIColor(red: 0, green: 0.42, blue: 0.40, alpha: 1)
            }))
        }
    }
}

private struct GuideView: View {
    @Environment(\.scenePhase) private var scenePhase
    @State private var enabled: Bool?
    @State private var openingSettings = false
    @State private var settingsError: String?

    private let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
        ?? "42 Events"
    private let extensionID = Bundle.main.bundleIdentifier.map { $0 + ".Extension" }
    private let profile = URL(string: "https://profile-v3.intra.42.fr/")!

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                header
                VStack(alignment: .leading, spacing: 16) {
                    step(1, enabled == true ? "Extension is on" : "Turn on the extension") {
                        Text("Settings → Apps → Safari → Extensions → \(name)")
                            .foregroundStyle(.secondary)
                        if #available(iOS 26.2, *), let extensionID {
                            Button(settingsButtonTitle) {
                                openingSettings = true
                                settingsError = nil
                                Task {
                                    defer { openingSettings = false }
                                    do {
                                        try await SFSafariSettings.openExtensionsSettings(forIdentifiers: [extensionID])
                                    } catch {
                                        settingsError = error.localizedDescription
                                    }
                                }
                            }
                            .font(.subheadline.weight(.semibold))
                            .buttonStyle(.bordered)
                            .controlSize(.large)
                            .disabled(openingSettings)
                            if let settingsError {
                                Text("Settings didn’t open. \(settingsError) Try again or follow the path above in Settings.")
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                    }
                    Divider()
                    step(2, "Allow website access") {
                        Text("Allow profile.intra.42.fr and profile-v3.intra.42.fr when Safari asks.")
                            .foregroundStyle(.secondary)
                    }
                    Divider()
                    step(3, "Visit your profile in Safari") {
                        Text("Sign in and reload the page. If you use another browser, copy the link into Safari.")
                            .foregroundStyle(.secondary)
                        HStack(spacing: 12) {
                            Link(destination: profile) {
                                Label("Open 42 Intra", systemImage: "arrow.up.right")
                            }
                            .buttonStyle(.borderedProminent)
                            CopyLinkButton(url: profile)
                        }
                        .font(.subheadline.weight(.semibold))
                        .controlSize(.large)
                    }
                }
                .padding(20)
                .background(.background, in: RoundedRectangle(cornerRadius: 24))
                privacy
                BuildLabel()
            }
            .frame(maxWidth: 560)
            .padding(.horizontal, 18)
            .padding(.vertical, 16)
            .frame(maxWidth: .infinity)
        }
        .background(Color(uiColor: .systemGroupedBackground))
        .toolbar(.hidden, for: .navigationBar)
        .task(id: scenePhase) {
            guard scenePhase == .active, #available(iOS 26.2, *), let extensionID else { return }
            enabled = try? await SFSafariExtensionManager.stateOfExtension(withIdentifier: extensionID).isEnabled
        }
    }

    private var settingsButtonTitle: LocalizedStringKey {
        if settingsError != nil { return "Try Opening Settings Again" }
        return enabled == true ? "Manage in Settings" : "Open Extension Settings"
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("Safari extension", systemImage: "puzzlepiece.extension.fill")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color(red: 0.65, green: 0.96, blue: 0.89))
            Text(name)
                .font(.largeTitle.bold())
                .accessibilityAddTraits(.isHeader)
            Text("See 42 Intra events in your time zone, copy links and add events to your calendar.")
                .fixedSize(horizontal: false, vertical: true)
            HStack {
                VStack(alignment: .leading, spacing: 8) {
                    NavigationLink {
                        DemoView()
                    } label: {
                        Label("Try the demo", systemImage: "play.fill")
                            .font(.headline)
                            .foregroundStyle(Color(red: 0, green: 0.31, blue: 0.30))
                            .padding(.horizontal, 22)
                            .padding(.vertical, 14)
                            .background(.white, in: Capsule())
                    }
                    .accessibilityIdentifier("openDemo")
                    Text("No sign-in required")
                        .font(.footnote)
                        .padding(.leading, 6)
                }
                Spacer()
                Image(systemName: "calendar.badge.clock")
                    .font(.system(size: 62, weight: .light))
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(.white, Color(red: 0.57, green: 0.94, blue: 0.86))
                    .rotationEffect(.degrees(-8))
                    .accessibilityHidden(true)
            }
            .padding(.top, 10)
        }
        .padding(22)
        .foregroundStyle(.white)
        .background(
            LinearGradient(colors: [
                Color(red: 0, green: 0.25, blue: 0.27),
                Color(red: 0, green: 0.45, blue: 0.41)
            ], startPoint: .topLeading, endPoint: .bottomTrailing),
            in: RoundedRectangle(cornerRadius: 26)
        )
    }

    private func step<Content: View>(_ number: Int, _ title: String, @ViewBuilder content: () -> Content) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: number == 1 && enabled == true ? "checkmark.circle.fill" : "\(number).circle.fill")
                .font(.title2)
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 7) {
                Text(title)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                content()
                    .font(.subheadline)
            }
        }
    }

    private var privacy: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("Your privacy", systemImage: "lock.fill")
                .font(.subheadline.bold())
            Text("This independent extension creates an iCalendar (.ics) file on your device. Review the event and choose a calendar before saving. Your calendar account may sync the saved event. 42 Events never reads your calendars.")
                .foregroundStyle(.secondary)
            HStack(spacing: 22) {
                Link("Privacy policy", destination: URL(string: "https://github.com/meoooh/42Events/blob/master/PRIVACY.md")!)
                Link("Support", destination: URL(string: "https://github.com/meoooh/42Events/issues")!)
            }
            .fontWeight(.semibold)
            .frame(minHeight: 44)
        }
        .font(.footnote)
        .padding(.horizontal, 8)
    }
}

private struct CopyLinkButton: View {
    let url: URL
    @State private var copied = false

    var body: some View {
        Button {
            UIPasteboard.general.url = url
            copied = true
        } label: {
            Image(systemName: copied ? "checkmark" : "doc.on.doc")
                .frame(width: 20)
        }
        .buttonStyle(.bordered)
        .accessibilityLabel(copied ? "Profile link copied" : "Copy profile link")
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .seconds(2))
            copied = false
        }
    }
}

#Preview("Setup") {
    NavigationStack { GuideView() }
}
