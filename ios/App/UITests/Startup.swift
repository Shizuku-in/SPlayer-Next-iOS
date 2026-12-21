import XCTest

final class Startup: XCTestCase {
    /// 空沙盒启动后，必须经过核心快照、页面请求和原生扫描才能显示资料库
    @MainActor
    func testLibraryAndAccounts() {
        let app = XCUIApplication()
        app.launch()
        let tab = app.buttons["资料库"]
        XCTAssertTrue(tab.waitForExistence(timeout: 25))
        tab.tap()
        let library = app.buttons["刷新本机音乐"]
        XCTAssertTrue(library.waitForExistence(timeout: 25), app.debugDescription)
        app.buttons["音乐账号"].tap()
        let cancel = app.buttons["取消"]
        XCTAssertTrue(cancel.waitForExistence(timeout: 5))
        cancel.tap()
        app.buttons["播放队列"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["这里还没有歌曲"].waitForExistence(timeout: 10))
    }
}
