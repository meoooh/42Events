import AppKit
import SafariServices
import SwiftUI

private let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "42 Events"

@main
struct GuideApp: App {
    var body: some Scene {
        Window(appName, id: "guide") {
            GuideView()
                .frame(minWidth: 380, minHeight: 340)
        }
        .defaultSize(width: 530, height: 610)
        .windowResizability(.contentMinSize)
        .windowStyle(.hiddenTitleBar)
    }
}

private struct GuideView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.colorScheme) private var scheme
    @State private var status = ExtensionStatus.checking
    @State private var guidance: String?
    private let extensionID = Bundle.main.bundleIdentifier! + ".Extension"
    private let profile = URL(string: "https://profile-v3.intra.42.fr/")!

    private var accent: Color {
        scheme == .dark ? Color(red: 0.47, green: 0.94, blue: 0.83) : Color(red: 0, green: 0.39, blue: 0.36)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                header
                VStack(alignment: .leading, spacing: 16) {
                    instruction("1.circle.fill", title: status == .enabled ? "Enabled in Safari" : "Enable \(appName)",
                                detail: "In Safari, choose Settings → Extensions and select \(appName).")
                    Divider()
                    instruction("2.circle.fill", title: "Allow access to your profile",
                                detail: "Sign in to 42 Intra. Allow the extension on your profile when Safari asks, then reload the page.")
                    actions
                    if let guidance {
                        Text(guidance)
                            .font(.callout)
                            .textSelection(.enabled)
                    }
                }
                .padding(20)
                .background(scheme == .dark ? Color.white.opacity(0.07) : .white, in: RoundedRectangle(cornerRadius: 18))
                instruction("cursorarrow", title: "In your agenda",
                            detail: "Click a time to switch between 12- and 24-hour formats. Click a date to switch between the day number and Today, D-1 or D-n. Click again to switch back. In the event pop-up, copy the link or click the title to open a new tab. Detail pages stay unchanged.")
                instruction("calendar", title: "Add to calendar",
                            detail: "Click .ics to download a file on your Mac. Click the calendar icon to open a Google Calendar draft with the title, times, location, a description excerpt and the event link. You decide whether to save.")
                HStack(spacing: 18) {
                    Text("Independent Safari extension")
                        .foregroundStyle(.secondary)
                    Spacer(minLength: 0)
                    Link("Privacy", destination: URL(string: "https://github.com/meoooh/42Events/blob/master/PRIVACY.md")!)
                    Link("Support", destination: URL(string: "https://github.com/meoooh/42Events/issues")!)
                }
                .font(.callout)
                BuildLabel()
            }
            .frame(maxWidth: 580)
            .padding(26)
            .frame(maxWidth: .infinity)
        }
        .background(scheme == .dark ? Color(red: 0.07, green: 0.12, blue: 0.12) : Color(red: 0.98, green: 0.97, blue: 0.94))
        .tint(accent)
        .onChange(of: scenePhase, initial: true) {
            guard scenePhase == .active else { return }
            SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionID) { state, _ in
                status = state.map { $0.isEnabled ? .enabled : .disabled } ?? .unavailable
            }
        }
    }

    private var header: some View {
        HStack(spacing: 14) {
            Image(nsImage: NSApplication.shared.applicationIconImage)
                .resizable()
                .frame(width: 76, height: 76)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(verbatim: appName)
                        .font(.largeTitle.bold())
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 4)
                    Label(status.rawValue, systemImage: status == .enabled ? "checkmark.circle.fill" : "puzzlepiece.extension")
                        .font(.callout.weight(.medium))
                        .foregroundStyle(accent)
                        .accessibilityLabel("Safari extension status, \(status.rawValue)")
                }
                Text("See 42 Intra events in your local time zone.")
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func instruction(_ symbol: String, title: String, detail: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol)
                .font(.title2)
                .frame(width: 22)
                .foregroundStyle(accent)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Text(detail)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var actions: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { buttons }
            VStack(alignment: .leading, spacing: 10) { buttons }
        }
        .controlSize(.large)
        .padding(.leading, 34)
    }

    @ViewBuilder private var buttons: some View {
        if status == .enabled {
            settingsButton
            profileButton.buttonStyle(.borderedProminent)
        } else {
            settingsButton.buttonStyle(.borderedProminent)
            profileButton
        }
    }

    private var settingsButton: some View {
        Button("Safari Settings…") {
            guidance = nil
            Task {
                do {
                    try await SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionID)
                } catch {
                    guidance = "Settings didn’t open. In Safari, choose Safari → Settings → Extensions."
                }
            }
        }
        .keyboardShortcut(",", modifiers: .command)
    }

    private var profileButton: some View {
        Button("Open 42 Intra", systemImage: "safari") {
            guidance = nil
            Task {
                let workspace = NSWorkspace.shared
                if let safari = workspace.urlForApplication(withBundleIdentifier: "com.apple.Safari"),
                   (try? await workspace.open([profile], withApplicationAt: safari, configuration: .init())) != nil {
                    return
                }
                guidance = "Open this address in Safari to use the extension. \(profile.absoluteString)"
            }
        }
        .keyboardShortcut("o", modifiers: .command)
    }
}

private enum ExtensionStatus: String {
    case checking = "Checking…"
    case enabled = "On"
    case disabled = "Off"
    case unavailable = "Check in Safari"
}
