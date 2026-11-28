import SwiftUI

enum PrimerTheme {
    static let ink = Color(red: 0.08, green: 0.16, blue: 0.20)
    static let teal = Color(red: 0.02, green: 0.43, blue: 0.40)
    static let paper = Color(red: 0.97, green: 0.97, blue: 0.94)
}

@main
@MainActor
struct FirstPrinciplesApp: App {
    @StateObject private var store = LearningStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            TabView {
                HomeView().tabItem { Label("Learn", systemImage: "sparkle.magnifyingglass") }
                LibraryView().tabItem { Label("Library", systemImage: "books.vertical") }
                SettingsView().tabItem { Label("Settings", systemImage: "slider.horizontal.3") }
            }
            .environmentObject(store)
            .tint(PrimerTheme.teal)
            .preferredColorScheme(.light)
            .sheet(item: $store.selectedGuide) { guide in
                GuideReader(guide: guide).environmentObject(store)
            }
            .alert("Something needs attention", isPresented: Binding(
                get: { store.errorMessage != nil },
                set: { if !$0 { store.errorMessage = nil } }
            )) {
                Button("OK", role: .cancel) { store.errorMessage = nil }
            } message: { Text(store.errorMessage ?? "") }
            .task {
                await store.refresh()
                store.resumePendingJob()
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { store.resumePendingJob() }
            }
        }
    }
}

struct PrimerCard<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        content
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.white, in: RoundedRectangle(cornerRadius: 20))
            .overlay(RoundedRectangle(cornerRadius: 20).stroke(PrimerTheme.ink.opacity(0.08)))
    }
}

struct BulletList: View {
    let items: [String]
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                HStack(alignment: .top, spacing: 12) {
                    Text("•").foregroundStyle(PrimerTheme.teal).accessibilityHidden(true)
                    Text(item).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }
}
