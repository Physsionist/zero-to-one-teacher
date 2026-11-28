import SwiftUI

struct GuideReader: View {
    let guide: Guide
    @EnvironmentObject private var store: LearningStore
    @Environment(\.dismiss) private var dismiss
    @State private var selectedSource: GuideSource?
    @State private var showsFeedback = false
    @State private var showsRevision = false

    var body: some View {
        NavigationStack {
            ScrollViewReader { scroll in
                ScrollView {
                    VStack(alignment: .leading, spacing: 30) {
                        header
                        PrimerCard {
                            VStack(alignment: .leading, spacing: 16) {
                                Text("What you’ll be able to do").font(.headline)
                                BulletList(items: guide.objectives)
                                if !guide.prerequisites.isEmpty {
                                    DisclosureGroup("Before you begin") {
                                        BulletList(items: guide.prerequisites).padding(.top, 10)
                                    }
                                }
                                if !guide.adaptation.isEmpty {
                                    Text(guide.adaptation).font(.subheadline).foregroundStyle(.secondary)
                                }
                            }
                        }
                        DisclosureGroup("Inside this primer") {
                            VStack(alignment: .leading, spacing: 14) {
                                ForEach(guide.sections) { section in
                                    Button(section.title) {
                                        withAnimation { scroll.scrollTo(section.id, anchor: .top) }
                                    }
                                    .buttonStyle(.plain).foregroundStyle(PrimerTheme.teal)
                                }
                            }.padding(.top, 12)
                        }
                        ForEach(guide.sections) { section in
                            VStack(alignment: .leading, spacing: 20) {
                                VStack(alignment: .leading, spacing: 8) {
                                    Text(section.title).font(.system(.title2, design: .serif).weight(.semibold))
                                        .accessibilityAddTraits(.isHeader)
                                    Text(section.purpose).font(.subheadline).foregroundStyle(.secondary)
                                    Text("About \(Int(section.minutes.rounded(.up))) min")
                                        .font(.caption).foregroundStyle(PrimerTheme.teal)
                                }
                                ForEach(Array(section.blocks.enumerated()), id: \.offset) { _, block in
                                    GuideBlockView(block: block, sources: guide.sources) { selectedSource = $0 }
                                }
                            }
                            .id(section.id)
                            Divider()
                        }
                        if !guide.nextSteps.isEmpty {
                            VStack(alignment: .leading, spacing: 16) {
                                Text("Your path from here").font(.system(.title2, design: .serif)).accessibilityAddTraits(.isHeader)
                                BulletList(items: guide.nextSteps)
                            }
                        }
                        PrimerCard {
                            VStack(alignment: .leading, spacing: 12) {
                                Text("Make the next explanation better").font(.headline)
                                Text("A few optional taps help your teacher adapt. No quiz required.")
                                    .font(.subheadline).foregroundStyle(.secondary)
                                Button("Share feedback") { showsFeedback = true }.buttonStyle(.borderedProminent)
                                if store.bootstrap?.liveAvailable == true && store.bootstrap?.unlocked == true {
                                    Button("Ask for a different explanation") { showsRevision = true }
                                        .disabled(store.isGenerating)
                                }
                            }
                        }
                        sourcesAndProvenance
                    }
                    .font(.system(.body, design: .serif))
                    .lineSpacing(5)
                    .textSelection(.enabled)
                    .frame(maxWidth: 700, alignment: .leading)
                    .padding(24)
                    .frame(maxWidth: .infinity)
                }
                .background(PrimerTheme.paper)
            }
            .foregroundStyle(PrimerTheme.ink)
            .navigationTitle("Your primer")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .sheet(item: $selectedSource) { SourceDetail(source: $0) }
            .sheet(isPresented: $showsFeedback) { FeedbackView(guideID: guide.id).environmentObject(store) }
            .sheet(isPresented: $showsRevision) {
                RevisionView(guide: guide) {
                    dismiss()
                }.environmentObject(store)
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 15) {
            Text(guide.mode == "sample" ? "SAMPLE PRIMER" : "YOUR PRIMER")
                .font(.caption.weight(.semibold)).tracking(2).foregroundStyle(PrimerTheme.teal)
            Text(guide.title).font(.system(.largeTitle, design: .serif).weight(.medium))
                .accessibilityAddTraits(.isHeader)
            Text(guide.subtitle).font(.title3).foregroundStyle(.secondary)
            Label("\(guide.minutes) min · Research as of \(PrimerFormat.date(guide.researchAsOf))", systemImage: "clock")
                .font(.caption).foregroundStyle(PrimerTheme.teal)
        }
    }

    private var sourcesAndProvenance: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Sources & context").font(.system(.title2, design: .serif)).accessibilityAddTraits(.isHeader)
            ForEach(Array(guide.sources.enumerated()), id: \.element.id) { index, source in
                Button { selectedSource = source } label: {
                    HStack(alignment: .top, spacing: 12) {
                        Text("\(index + 1)").font(.caption.monospacedDigit()).padding(7).background(PrimerTheme.teal.opacity(0.1), in: Circle())
                        VStack(alignment: .leading, spacing: 4) {
                            Text(source.title).font(.subheadline.weight(.medium))
                            Text("\(source.kind.capitalized) · \(source.accessLabel)")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }.buttonStyle(.plain)
            }
            DisclosureGroup("How this primer was made") {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Model: \(guide.provenance.model)")
                    Text("Harness: \(guide.provenance.harnessVersion) · Profile version \(guide.provenance.profileVersion)")
                    Text(guide.provenance.reviewed ? "The teaching workflow completed its review stage." : "This primer has not completed the review stage.")
                    BulletList(items: guide.provenance.limitations)
                }.font(.footnote).foregroundStyle(.secondary).padding(.top, 10)
            }
        }
    }
}

struct GuideBlockView: View {
    let block: GuideBlock
    let sources: [GuideSource]
    let openSource: (GuideSource) -> Void

    @ViewBuilder var body: some View {
        switch block {
        case let .paragraph(text, sourceIDs):
            VStack(alignment: .leading, spacing: 8) {
                Text(text).fixedSize(horizontal: false, vertical: true)
                citations(sourceIDs)
            }
        case let .callout(title, text, tone):
            VStack(alignment: .leading, spacing: 10) {
                Label(title, systemImage: tone == "caution" ? "exclamationmark.circle" : tone == "example" ? "lightbulb" : "sparkle")
                    .font(.system(.headline, design: .default))
                Text(text).fixedSize(horizontal: false, vertical: true)
            }
            .padding(18).frame(maxWidth: .infinity, alignment: .leading)
            .background(PrimerTheme.teal.opacity(tone == "caution" ? 0.05 : 0.09), in: RoundedRectangle(cornerRadius: 14))
        case let .list(items):
            BulletList(items: items)
        case let .comparison(title, question, columns, rows, takeaway):
            VStack(alignment: .leading, spacing: 14) {
                Text(title).font(.headline)
                Text(question).font(.subheadline).foregroundStyle(.secondary)
                ScrollView(.horizontal) {
                    VStack(alignment: .leading, spacing: 0) {
                        HStack(alignment: .top, spacing: 0) {
                            ForEach(Array(columns.enumerated()), id: \.offset) { _, column in
                                Text(column).font(.system(.subheadline, design: .default).weight(.semibold))
                                    .frame(width: 155, alignment: .leading).padding(12)
                            }
                        }.background(PrimerTheme.teal.opacity(0.12))
                        ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                            HStack(alignment: .top, spacing: 0) {
                                ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                                    Text(cell).font(.subheadline).fixedSize(horizontal: false, vertical: true)
                                        .frame(width: 155, alignment: .leading).padding(12)
                                }
                            }.background(index.isMultiple(of: 2) ? Color.white : PrimerTheme.teal.opacity(0.04))
                        }
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .accessibilityLabel("Comparison table. Swipe horizontally to read all columns.")
                Text(takeaway).font(.subheadline.weight(.medium))
            }
        case let .process(title, question, steps, takeaway):
            VStack(alignment: .leading, spacing: 16) {
                Text(title).font(.headline)
                Text(question).font(.subheadline).foregroundStyle(.secondary)
                ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                    HStack(alignment: .top, spacing: 14) {
                        Text("\(index + 1)").font(.system(.subheadline, design: .default).weight(.semibold))
                            .foregroundStyle(.white).padding(10).background(PrimerTheme.teal, in: Circle())
                        VStack(alignment: .leading, spacing: 6) {
                            Text(step.title).font(.headline)
                            Text(step.text).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                Text(takeaway).font(.subheadline.weight(.medium))
            }.padding(18).frame(maxWidth: .infinity, alignment: .leading)
                .background(.white, in: RoundedRectangle(cornerRadius: 14))
        case let .deepDive(title, text, sourceIDs):
            DisclosureGroup(title) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(text).fixedSize(horizontal: false, vertical: true)
                    citations(sourceIDs)
                }.padding(.top, 12)
            }.padding(16).background(.white, in: RoundedRectangle(cornerRadius: 12))
        case let .check(question, answer, explanation):
            VStack(alignment: .leading, spacing: 14) {
                Label("Try a thought experiment", systemImage: "brain.head.profile")
                    .font(.system(.caption, design: .default).weight(.semibold)).foregroundStyle(PrimerTheme.teal)
                Text(question).fontWeight(.medium)
                DisclosureGroup("Show the reasoning") {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(answer).fontWeight(.medium)
                        Text(explanation)
                    }.padding(.top, 10)
                }
            }.padding(18).background(PrimerTheme.teal.opacity(0.07), in: RoundedRectangle(cornerRadius: 14))
        }
    }

    private func citations(_ ids: [String]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(ids, id: \.self) { id in
                    if let source = sources.first(where: { $0.id == id }), let index = sources.firstIndex(where: { $0.id == id }) {
                        Button { openSource(source) } label: {
                            Text("Source \(index + 1)").font(.system(.caption, design: .default))
                        }.buttonStyle(.bordered).accessibilityLabel("Source \(index + 1): \(source.title)")
                    }
                }
            }
        }
    }
}

struct SourceDetail: View {
    let source: GuideSource
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    Text(source.title).font(.system(.title2, design: .serif).weight(.medium))
                    Text(source.authors).foregroundStyle(.secondary)
                    Text("Published \(PrimerFormat.date(source.publishedAt)) · Accessed \(PrimerFormat.date(source.accessedAt))")
                        .font(.caption).foregroundStyle(.secondary)
                    Label("Access: \(source.accessLabel)", systemImage: "doc.text.magnifyingglass")
                        .font(.subheadline)
                    if !source.excerpt.isEmpty {
                        Text("Evidence excerpt").font(.headline)
                        Text(source.excerpt).font(.system(.body, design: .serif)).textSelection(.enabled)
                    }
                    if !source.limitation.isEmpty {
                        Text("Limits of this evidence").font(.headline)
                        Text(source.limitation).foregroundStyle(.secondary)
                    }
                    if let url = URL(string: source.url), ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
                        Link(destination: url) { Label("Read original source", systemImage: "arrow.up.right.square") }
                            .buttonStyle(.borderedProminent)
                    }
                }.padding(24).frame(maxWidth: 700, alignment: .leading).frame(maxWidth: .infinity)
            }
            .background(PrimerTheme.paper)
            .navigationTitle("Evidence")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}

struct RevisionView: View {
    let guide: Guide
    let onSubmitted: () -> Void
    @EnvironmentObject private var store: LearningStore
    @Environment(\.dismiss) private var dismiss
    @State private var instruction = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("What would help?") {
                    TextField("For example: explain the equations using a small numerical example.", text: $instruction, axis: .vertical)
                        .lineLimit(4...8)
                        .onChange(of: instruction) { _, value in
                            if value.count > 1000 { instruction = String(value.prefix(1000)) }
                        }
                }
                Section {
                    Text("Your original primer stays in your library. This creates a new version using your current profile.")
                        .font(.footnote).foregroundStyle(.secondary)
                    Button("Build another explanation") {
                        store.create(query: guide.query, minutes: guide.minutes, parentGuideID: guide.id, instruction: instruction)
                        dismiss()
                        onSubmitted()
                    }.disabled(instruction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.isGenerating)
                }
            }
            .navigationTitle("Another angle")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
}
