// The Mac app's own window, web view and Radius code against a running OpenRadius: `scripts/check-mac-app.ts` puts this
// file among PiKit's tests and says through the environment which Pis and which server are there.

import AppKit
import Foundation
import SwiftUI
import Testing
import WebKit

@testable import PiKit

@Suite(.timeLimit(.minutes(1)), .serialized) @MainActor struct OpenRadiusTests {
	private static func named(_ name: String) throws -> String {
		try #require(ProcessInfo.processInfo.environment[name], "run by scripts/check-mac-app.ts")
	}

	/// The default Pi, whose sign-in the app uses.
	private let channel: CommandChannel
	private let gateway: String
	private let organization: String
	/// Another Pi of the account.
	private let server: String
	private let route: PiKit.Pi.Route

	init() throws {
		let directory = URL(filePath: try Self.named("OPENRADIUS_DEFAULT_PI"))
		gateway = try Self.named("OPENRADIUS_GATEWAY")
		organization = try Self.named("OPENRADIUS_ORGANIZATION")
		server = try Self.named("OPENRADIUS_SERVER")
		channel = CommandChannel(dataDirectory: directory)
		route = .radius(gateway: gateway, organization: organization, server: server, via: directory)
	}

	private func shown(_ model: PiWindowModel, _ query: String) async throws {
		var seen = ""
		try await until("the Pi's page is shown") {
			// What it went through, for a run that never gets there. The state names no secret.
			let now = "\(model.state) at \(model.page.url?.host() ?? "-") \(model.page.url?.path() ?? "-")"
			if now != seen { print("window:", now) }
			seen = now
			return model.state.isShown && model.page.url?.query()?.contains(query) == true
		}
	}

	@Test func theAppListsTheAccountsPis() async throws {
		guard case .pis(let account, let pis) = try await channel.radiusPis() else {
			Issue.record("no listing")
			return
		}
		#expect(account.gateway == gateway && account.organization == organization)
		let other = try #require(pis.first { $0.server == server })
		#expect(other.state == .running && other.hostBridge && other.whose == .own && other.name != nil)
	}

	@Test func aWindowShowsThePiAndAnExpiredCookieIsGotAgain() async throws {
		_ = NSApplication.shared
		let model = PiWindowModel(route: route, open: { Issue.record("opened \($0)") })
		let window = NSWindow(
			contentRect: CGRect(x: 0, y: 0, width: 900, height: 600),
			styleMask: [.titled, .closable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
		window.isReleasedWhenClosed = false
		// A page that is not drawn never says it is ready: the window lies behind all others, and WebKit draws it even so.
		let view = NSHostingView(rootView: WebView(model.page))
		window.contentView = view
		window.orderBack(nil)
		view.layoutSubtreeIfNeeded()
		view.anyWebView?.setValue(false, forKey: "windowOcclusionDetectionEnabled")
		defer { window.close() }
		model.attach(to: window)
		model.pageModel.follow(watched: true)
		let run = Task { await model.pageModel.run() }
		defer { run.cancel() }

		try await shown(model, "app=pi.home.app")
		let origin = try #require(model.page.url?.host())
		#expect(origin.contains(".tun."), "through the relay, not on the Pi's own port")

		// As after twelve hours without a renewal: the origin sends the page to the gateway, which the app takes as its
		// Pi lost, and opens it again where it was.
		let store = WKWebsiteDataStore(forIdentifier: route.connection().dataStoreID).httpCookieStore
		let views = await store.allCookies().filter { $0.domain == origin }
		#expect(views.count == 1 && views.allSatisfy { $0.isHTTPOnly })
		for view in views { await store.deleteCookie(view) }
		_ = try await model.page.callJavaScript("location.href = '/?app=pi.coding.app'")
		try await until("a new cookie") { await store.allCookies().contains { $0.domain == origin } }
		try await shown(model, "app=pi.coding.app")

		// A renewal, as every six hours: the page stays, and its next requests are let in.
		let connection = try #require(model.pageModel.connection as? RadiusConnection)
		#expect(try await connection.origin().host() == origin)
		_ = try await model.page.callJavaScript("location.href = '/?app=pi.home.app'")
		try await shown(model, "app=pi.home.app")
	}

	/// Removes what the page kept on this Mac, once WebKit let go of it.
	@Test func zTheTestsLeaveNoDataStoreBehind() async throws {
		let store = route.connection().dataStoreID
		try await until("the data store removed") {
			(try? await WKWebsiteDataStore.remove(forIdentifier: store)) != nil
		}
	}
}
