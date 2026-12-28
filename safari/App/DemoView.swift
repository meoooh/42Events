import EventKit
import EventKitUI
import SwiftUI
import WebKit

struct DemoView: View {
    @State private var failed = false
    @State private var preview: SampleEvent?

    var body: some View {
        Group {
            if !failed, let file = Bundle.main.url(forResource: "demo", withExtension: "html")?.absoluteURL {
                DemoPage(file: file, failed: $failed, preview: $preview)
            } else {
                ContentUnavailableView(
                    "Demo unavailable",
                    systemImage: "calendar.badge.exclamationmark",
                    description: Text("Return to the setup guide and try again.")
                )
            }
        }
        .navigationTitle("42 Events Demo")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .sheet(item: $preview) { sample in
            CalendarEditor(sample: sample)
        }
    }
}

private struct DemoPage: UIViewRepresentable {
    let file: URL
    @Binding var failed: Bool
    @Binding var preview: SampleEvent?

    func makeCoordinator() -> Coordinator {
        Coordinator(page: self)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(context.coordinator, name: "previewEvent")
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.allowsLinkPreview = false
        webView.navigationDelegate = context.coordinator
        webView.underPageBackgroundColor = .systemGroupedBackground
        webView.loadFileURL(file, allowingReadAccessTo: file.deletingLastPathComponent())
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "previewEvent")
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        let page: DemoPage

        init(page: DemoPage) {
            self.page = page
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
            guard action.targetFrame?.isMainFrame == true, action.request.url?.absoluteURL == page.file else { return .cancel }
            return .allow
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "previewEvent", message.frameInfo.isMainFrame,
                  message.frameInfo.request.url?.absoluteURL == page.file, message.webView?.url?.absoluteURL == page.file,
                  page.preview == nil, let sample = SampleEvent(message.body) else { return }
            page.preview = sample
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
            if (error as NSError).code != NSURLErrorCancelled { page.failed = true }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
            if (error as NSError).code != NSURLErrorCancelled { page.failed = true }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            page.failed = true
        }
    }
}

// Only the bundled sample agenda can present this editor. Safari uses an .ics file.
private struct SampleEvent: Identifiable {
    let id: URL
    let title: String
    let location: String
    let notes: String
    let start: Date
    let end: Date

    init?(_ body: Any) {
        let paths = ["exams/1001", "exams/1002", "events/1003", "events/1004", "events/1005", "events/1006"]
        guard let fields = body as? [String: String], fields.count == 6,
              let link = fields["url"], let url = URL(string: link), let path = url.fragment,
              paths.contains(path), link == "https://example.org/#\(path)",
              let title = fields["title"], !title.isEmpty, title.count <= 100,
              let location = fields["location"], location.count <= 100,
              let notes = fields["notes"], notes.count <= 1_000,
              let start = Self.date(fields["start"]), let end = Self.date(fields["end"]),
              end > start, end.timeIntervalSince(start) <= 24 * 60 * 60 else { return nil }
        self.id = url
        self.title = "Demo · \(title)"
        self.location = location
        self.notes = notes
        self.start = start
        self.end = end
    }

    private static func date(_ string: String?) -> Date? {
        guard let string, string.utf8.count == 24, string.hasSuffix("Z") else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = parser.date(from: string), parser.string(from: date) == string else { return nil }
        return date
    }
}

private struct CalendarEditor: UIViewControllerRepresentable {
    let sample: SampleEvent
    @Environment(\.dismiss) private var dismiss

    func makeCoordinator() -> Coordinator { Coordinator(dismiss: dismiss) }

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        // EventKitUI handles calendar selection and saving without granting this app calendar access.
        let store = EKEventStore()
        let event = EKEvent(eventStore: store)
        event.title = sample.title
        event.location = sample.location
        event.notes = sample.notes
        event.url = sample.id
        event.startDate = sample.start
        event.endDate = sample.end
        let editor = EKEventEditViewController()
        editor.eventStore = store
        editor.event = event
        editor.editViewDelegate = context.coordinator
        return editor
    }

    func updateUIViewController(_ controller: EKEventEditViewController, context: Context) {}

    @MainActor
    final class Coordinator: NSObject, EKEventEditViewDelegate {
        let dismiss: DismissAction

        init(dismiss: DismissAction) {
            self.dismiss = dismiss
        }

        nonisolated func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
            Task { @MainActor in self.dismiss() }
        }
    }
}

#Preview("Demo") {
    NavigationStack { DemoView() }
}
