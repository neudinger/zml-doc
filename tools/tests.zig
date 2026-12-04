const std = @import("std");
const files = @import("files.zig");
const website = @import("website.zig");
const paths = @import("paths");

const Fixture = struct {
    temporary: std.testing.TmpDir,
    arena: std.heap.ArenaAllocator,
    directory: []const u8,

    fn init() !Fixture {
        var temporary = std.testing.tmpDir(.{});
        errdefer temporary.cleanup();
        var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
        errdefer arena.deinit();
        const directory = try temporary.dir.realPathFileAlloc(
            std.testing.io,
            ".",
            arena.allocator(),
        );
        return .{ .temporary = temporary, .arena = arena, .directory = directory };
    }

    fn deinit(self: *Fixture) void {
        self.temporary.cleanup();
        self.arena.deinit();
    }

    fn path(self: *Fixture, relative: []const u8) ![]const u8 {
        return std.fs.path.join(self.arena.allocator(), &.{ self.directory, relative });
    }

    fn put(self: *Fixture, relative: []const u8, contents: []const u8) !void {
        try files.write(std.testing.io, try self.path(relative), contents);
    }

    fn validate(self: *Fixture) !website.Result {
        return website.validate(self.arena.allocator(), std.testing.io, self.directory);
    }
};

test "validation resolves deployment prefixes, fragments, and encoded asset paths" {
    var fixture = try Fixture.init();
    defer fixture.deinit();
    try fixture.put("index.html",
        \\<body data-site-root="/docs/">
        \\<h1>Home</h1><a href="/docs/guide/?one=1&amp;two=2#result">Guide</a>
        \\<a href="https://example.com/external/">External</a>
        \\<img src="/docs/sample%20file.svg" alt="">
        \\</body>
    );
    try fixture.put("guide/index.html",
        \\<h1>Guide</h1><h2 id="result">Result</h2><a href="../">Home</a>
    );
    try fixture.put("sample file.svg", "<svg></svg>");
    const result = try fixture.validate();
    try std.testing.expectEqual(@as(usize, 2), result.pages);
    try std.testing.expectEqual(@as(usize, 3), result.references);
}

test "validation rejects broken references, duplicate IDs, and multiple H1 headings" {
    var fixture = try Fixture.init();
    defer fixture.deinit();
    const Case = struct { html: []const u8, failure: anyerror };
    const cases = [_]Case{
        .{
            .html = "<h1>Home</h1><a href=\"/missing/\">Bad</a>",
            .failure = error.MissingLocalReference,
        },
        .{
            .html = "<h1>Home</h1><a href=\"#absent\">Bad</a>",
            .failure = error.MissingFragment,
        },
        .{
            .html = "<h1>Home</h1><i id=\"same\"></i><b id=\"same\"></b>",
            .failure = error.DuplicateHtmlId,
        },
        .{
            .html = "<h1>Home</h1><h1>Another</h1>",
            .failure = error.InvalidHeadingCount,
        },
        .{
            .html = "<h1>Home</h1><img src=\"missing.svg\" alt=\"\">",
            .failure = error.MissingLocalReference,
        },
    };
    for (cases) |case| {
        try fixture.put("index.html", try std.fmt.allocPrint(
            fixture.arena.allocator(),
            "<body data-site-root=\"/\">{s}</body>",
            .{case.html},
        ));
        try std.testing.expectError(case.failure, fixture.validate());
    }
}

test "custom data attributes are not HTML identifiers or source references" {
    var fixture = try Fixture.init();
    defer fixture.deinit();
    try fixture.put("index.html",
        \\<body data-site-root="/">
        \\<h1 id="title" data-id="title">Home</h1>
        \\<span data-src="not-an-asset" data-href="not-a-link"></span>
        \\</body>
    );
    _ = try fixture.validate();
}

test "preflight rejects duplicate page routes and page asset collisions" {
    var fixture = try Fixture.init();
    defer fixture.deinit();
    const allocator = fixture.arena.allocator();
    try fixture.put("layouts/content.shtml", "layout");
    try fixture.put("assets/site.css", "style");
    try fixture.put("content/index.smd", "home");
    try fixture.put("content/guide.smd", "page");
    try fixture.put("content/guide/index.smd", "duplicate");
    try std.testing.expectError(
        error.DuplicatePageRoute,
        website.preflight(allocator, std.testing.io, fixture.directory),
    );
    try fixture.temporary.dir.deleteFile(std.testing.io, "content/guide.smd");
    try fixture.put("assets/guide/index.html", "collision");
    try std.testing.expectError(
        error.PageAssetCollision,
        website.preflight(allocator, std.testing.io, fixture.directory),
    );
}

test "URL normalization rejects invalid escapes and paths outside the site root" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const allocator = arena.allocator();
    try std.testing.expectError(error.InvalidUrl, website.decode(allocator, "%zz"));
    try std.testing.expectError(error.InvalidUrl, website.decode(allocator, "%00"));
    try std.testing.expectError(error.InvalidUrl, website.decode(allocator, "%5c"));
    try std.testing.expectError(error.PathEscapesRoot, website.localPath(allocator, "../x"));
    try std.testing.expectError(
        error.MissingLocalReference,
        website.sitePath(allocator, "/elsewhere/", "docs"),
    );
}

fn checkDrafterHandoffs(fixture: *Fixture) !void {
    const allocator = fixture.arena.allocator();
    const html = try files.read(allocator, std.testing.io, try fixture.path("dist/llmd/reference/models/index.html"));
    const catalog_start = std.mem.cut(u8, html, "data-model-catalog=\"chat\"") orelse return error.MissingCatalog;
    const catalog = (std.mem.cut(u8, catalog_start[1], "</table>") orelse return error.MissingCatalog)[0];
    const launch_route = "/llmd/tutorial/start/";
    const launch = try files.read(allocator, std.testing.io, try fixture.path("dist" ++ launch_route ++ "index.html"));
    const workspace = (std.mem.cut(u8, launch, "data-llmd-models") orelse return error.MissingModels)[1];
    var checkpoints: std.StringHashMapUnmanaged(void) = .empty;
    var pairs: std.StringHashMapUnmanaged(void) = .empty;
    var workspace_rows = std.mem.splitSequence(u8, workspace, "</div>");
    while (workspace_rows.next()) |row| {
        if (std.mem.indexOf(u8, row, "data-capability=\"chat\"") == null) continue;
        var model = website.attributes(row, "data-checkpoint");
        const checkpoint = model.next() orelse continue;
        try std.testing.expect(!(try checkpoints.getOrPut(allocator, checkpoint)).found_existing);
        var drafters = website.attributes(row, "data-drafter");
        while (drafters.next()) |drafter| {
            const pair = try std.mem.join(allocator, " ", &.{ checkpoint, drafter });
            try std.testing.expect(!(try pairs.getOrPut(allocator, pair)).found_existing);
        }
    }
    try std.testing.expect(checkpoints.count() >= 18);
    try std.testing.expect(pairs.count() >= 53);

    var rows = std.mem.splitSequence(u8, catalog, "</tr>");
    while (rows.next()) |row| {
        var model = website.attributes(row, "data-checkpoint");
        const checkpoint = model.next() orelse continue;
        try std.testing.expect(checkpoints.remove(checkpoint));
        var drafters = website.attributes(row, "data-drafter");
        while (drafters.next()) |drafter| {
            try std.testing.expect(pairs.remove(try std.mem.join(allocator, " ", &.{ checkpoint, drafter })));
        }
        var linked: std.StringHashMapUnmanaged(void) = .empty;
        var backends = website.attributes(row, "data-backend");
        while (backends.next()) |backend| {
            try std.testing.expect(!(try linked.getOrPut(allocator, backend)).found_existing);
        }
        var hrefs = website.attributes(row, "href");
        while (hrefs.next()) |href| {
            const path, const query = std.mem.cutScalar(u8, href, '?') orelse continue;
            try std.testing.expect(std.mem.endsWith(u8, path, launch_route));
            var params: std.StringHashMapUnmanaged([]const u8) = .empty;
            var fields = std.mem.splitScalar(u8, try std.mem.replaceOwned(u8, allocator, query, "&amp;", "&"), '&');
            while (fields.next()) |field| {
                const key, const value = std.mem.cutScalar(u8, field, '=') orelse return error.InvalidUrl;
                try params.putNoClobber(allocator, key, try website.decode(allocator, value));
            }
            try std.testing.expectEqualStrings(checkpoint, params.get("model") orelse return error.MissingModel);
            try std.testing.expectEqualStrings("chat", params.get("request") orelse return error.MissingCapability);
            try std.testing.expect(linked.remove(params.get("backend") orelse return error.MissingBackend));
        }
        try std.testing.expectEqual(@as(usize, 0), linked.count());
    }
    try std.testing.expectEqual(@as(usize, 0), pairs.count());
    try std.testing.expectEqual(@as(usize, 0), checkpoints.count());
}

fn checkRemovedRedirects(fixture: *Fixture) !void {
    for ([_][]const u8{
        "dist/llmd/tutorial/quickstart/index.html",
        "dist/llmd/howto/configure-launch/2026.11.3/index.html",
        "dist/llmd/developer-guide/index.html",
        "dist/llmd/quickstart/index.html",
        "dist/llmd/user-guide/configure-launch/index.html",
        "dist/llmd/launch/index.html",
        "dist/llmd/quickstart-apple-silicon/index.html",
        "dist/operations/deployment/index.html",
        "dist/reference/environment/index.html",
        "dist/start/index.html",
        "dist/zml/cli-reference/environment-variables/index.html",
    }) |path| {
        try std.testing.expect(!try files.exists(std.testing.io, try fixture.path(path)));
    }
}

fn checkProductLinks(fixture: *Fixture) !void {
    const allocator = fixture.arena.allocator();
    const home = try files.read(allocator, std.testing.io, try fixture.path("dist/index.html"));
    var roots = website.attributes(home, "data-site-root");
    const root = roots.next() orelse return error.InvalidSiteRoot;
    for (try files.list(allocator, std.testing.io, try fixture.path("dist"))) |path| {
        const zml = std.mem.startsWith(u8, path, "zml/");
        if ((!zml and !std.mem.startsWith(u8, path, "llmd/")) or !std.mem.endsWith(u8, path, ".html")) continue;
        const page = try files.read(allocator, std.testing.io, try fixture.path(try std.fs.path.join(allocator, &.{ "dist", path })));
        try std.testing.expect(std.mem.indexOf(u8, page, "class=\"page-width product-tabs\"") == null);
        const other_product = try std.fmt.allocPrint(allocator, "{s}{s}/", .{ root, if (zml) "llmd" else "zml" });
        var links = website.attributes(page, "href");
        while (links.next()) |link| {
            if (std.mem.eql(u8, path, "llmd/index.html") and std.mem.eql(u8, link, other_product)) continue;
            try std.testing.expect(!std.mem.startsWith(u8, link, other_product));
        }
        if (std.mem.indexOf(u8, page, "http-equiv=\"refresh\"") != null) continue;
        const brand_route: []const u8, const brand_label: []const u8 = if (std.mem.eql(u8, path, "zml/index.html"))
            .{ "", "Site homepage" }
        else if (zml)
            .{ "zml/", "ZML documentation home" }
        else
            .{ "llmd/", "LLMD documentation home" };
        const brand = try std.fmt.allocPrint(allocator, "class=\"brand\" href=\"{s}{s}\" aria-label=\"{s}\"", .{
            root, brand_route, brand_label,
        });
        try std.testing.expect(std.mem.indexOf(u8, page, brand) != null);
        const search_bundle = try std.fmt.allocPrint(allocator, "bundle-path=\"{s}docs-search/\"", .{root});
        try std.testing.expect(std.mem.indexOf(u8, page, search_bundle) != null);
        try std.testing.expect(std.mem.indexOf(u8, page, "<pagefind-modal-trigger ") != null);
    }
}

fn checkLandingPage(fixture: *Fixture) !void {
    const allocator = fixture.arena.allocator();
    const landing = try files.read(allocator, std.testing.io, try fixture.path("dist/llmd/index.html"));
    try std.testing.expect(std.mem.indexOf(u8, landing, "http-equiv=\"refresh\"") == null);
    try std.testing.expect(std.mem.indexOf(u8, landing, "<h1>LLMD</h1>") != null);
    const footer = std.mem.cut(u8, landing, "<footer ") orelse return error.MissingLandingFooter;
    const body = std.mem.cut(u8, footer[0], "<body ") orelse return error.MissingLandingBody;
    try std.testing.expect(std.mem.indexOf(u8, body[1], "ZML") == null);
    try std.testing.expect(std.mem.indexOf(u8, footer[1], "Looking for ZML the framework documentation ?") != null);
    var roots = website.attributes(landing, "data-site-root");
    const root = roots.next() orelse return error.InvalidSiteRoot;
    for ([_][]const u8{
        "llmd/tutorial/start/", "llmd/reference/models/", "llmd/howto/connect-an-application-to-llmd/",
    }, [_][]const u8{
        "serve-models-with-llmd", "browse-available-models", "connect-existing-application",
    }) |route, id| {
        const action_id = try std.fmt.allocPrint(allocator, "id=\"{s}\"", .{id});
        const action = std.mem.cut(u8, body[1], action_id) orelse return error.MissingLandingAction;
        const contents = std.mem.cut(u8, action[1], "</a>") orelse return error.MissingLandingAction;
        const href = try std.fmt.allocPrint(allocator, "href=\"{s}{s}\"", .{ root, route });
        try std.testing.expect(std.mem.indexOf(u8, contents[0], href) != null);
    }
    const zml_link = try std.fmt.allocPrint(allocator, "href=\"{s}zml/\"", .{root});
    try std.testing.expect(std.mem.indexOf(u8, footer[1], zml_link) != null);
}

fn checkSearchIndexes(fixture: *Fixture) !void {
    const allocator = fixture.arena.allocator();
    try std.testing.expect(!try files.exists(std.testing.io, try fixture.path("dist/pagefind")));
    const adapter = try files.read(allocator, std.testing.io, "assets/docs-search/pagefind.js");
    try std.testing.expectEqualStrings(adapter, try files.read(allocator, std.testing.io, try fixture.path("dist/docs-search/pagefind.js")));
    for ([_][]const u8{ "zml", "llmd" }) |product| {
        const directory = try fixture.path(try std.fmt.allocPrint(allocator, "dist/{s}", .{product}));
        const entry = try std.json.parseFromSlice(std.json.Value, allocator, try files.read(
            allocator,
            std.testing.io,
            try std.fs.path.join(allocator, &.{ directory, "pagefind/pagefind-entry.json" }),
        ), .{});
        defer entry.deinit();
        var indexed_pages: i64 = 0;
        for (entry.value.object.get("languages").?.object.values()) |language| {
            indexed_pages += language.object.get("page_count").?.integer;
        }
        var expected_pages: i64 = 0;
        for (try files.list(allocator, std.testing.io, directory)) |path| {
            if (!std.mem.endsWith(u8, path, ".html")) continue;
            const page = try files.read(allocator, std.testing.io, try std.fs.path.join(allocator, &.{ directory, path }));
            if (std.mem.indexOf(u8, page, "data-pagefind-body") != null) expected_pages += 1;
        }
        try std.testing.expect(expected_pages > 0);
        try std.testing.expectEqual(expected_pages, indexed_pages);
        try std.testing.expect(!try files.exists(std.testing.io, try std.fs.path.join(allocator, &.{ directory, "docs-search" })));
        for ([_][]const u8{ "pagefind/pagefind.js", "pagefind/pagefind-component-ui.js" }) |asset| {
            try std.testing.expect(try files.exists(std.testing.io, try std.fs.path.join(allocator, &.{ directory, asset })));
        }
    }
}

test "render and validation failures preserve the last site; success removes stale output" {
    var fixture = try Fixture.init();
    defer fixture.deinit();
    const allocator = fixture.arena.allocator();
    for ([_][]const u8{ "content", "layouts", "assets" }) |directory| {
        for (try files.list(allocator, std.testing.io, directory)) |relative| {
            const source = try std.fs.path.join(allocator, &.{ directory, relative });
            try fixture.put(source, try files.read(allocator, std.testing.io, source));
        }
    }
    // Exercise project-site links even when the developer previews at the domain root.
    const config = try files.read(allocator, std.testing.io, "zine.ziggy");
    try fixture.put("zine.ziggy", if (std.mem.indexOf(u8, config, ".url_path_prefix") != null)
        config
    else
        try std.mem.replaceOwned(u8, allocator, config, ".site = .simple(.{", ".site = .simple(.{\n    .url_path_prefix = \"zml-doc\","));
    try fixture.put("dist/previous.txt", "Last valid build");
    const original_home = try files.read(allocator, std.testing.io, "content/index.smd");
    const original_llmd = try files.read(allocator, std.testing.io, "content/llmd/index.smd");
    const options: website.Options = .{
        .pagefind_executable = paths.pagefind_executable,
        .api_assets = .{ .wasm = paths.zml_api_wasm, .sources = paths.zml_api_sources },
        .zine_executable = try std.Io.Dir.cwd().realPathFileAlloc(
            std.testing.io,
            paths.zine_executable,
            allocator,
        ),
        .site_directory = fixture.directory,
        .output_directory = try fixture.path("dist"),
        .engine_stderr = .ignore,
    };
    try fixture.put("content/llmd/index.smd", try std.fmt.allocPrint(
        allocator,
        "{s}\n~~~=html\n<a href=\"/missing/\">Broken</a>\n~~~\n",
        .{original_llmd},
    ));
    try std.testing.expectError(
        error.MissingLocalReference,
        website.build(allocator, std.testing.io, options),
    );
    try fixture.put("content/llmd/index.smd", original_llmd);
    try fixture.put("content/index.smd", "---\ninvalid frontmatter\n---\n");
    try std.testing.expectError(
        error.ZineFailed,
        website.build(allocator, std.testing.io, options),
    );
    try std.testing.expectEqualStrings(
        "Last valid build",
        try files.read(allocator, std.testing.io, try fixture.path("dist/previous.txt")),
    );
    try fixture.put("content/index.smd", original_home);
    _ = try website.build(allocator, std.testing.io, options);
    try checkDrafterHandoffs(&fixture);
    try checkRemovedRedirects(&fixture);
    const zml_index = try files.read(allocator, std.testing.io, "content/zml/index.smd");
    const zml_hidden = std.mem.indexOf(u8, zml_index, "\n.draft = true,\n") != null;
    try checkProductLinks(&fixture);
    try checkLandingPage(&fixture);
    try checkSearchIndexes(&fixture);
    const environment = try files.read(allocator, std.testing.io, try fixture.path("dist/llmd/reference/environment-variables/index.html"));
    try std.testing.expect(std.mem.indexOf(u8, environment, "id=\"env-GOOGLE_APPLICATION_CREDENTIALS\"") != null);
    try std.testing.expect(!try files.exists(std.testing.io, try fixture.path("dist/zml-environment-frontmatter.ziggy")));
    if (zml_hidden) {
        for ([_][]const u8{ "dist/zml", "dist/zml-api", "dist/zml-api.js", "dist/zml-api.css" }) |path| {
            try std.testing.expect(!try files.exists(std.testing.io, try fixture.path(path)));
        }
    } else {
        const api = try files.read(allocator, std.testing.io, try fixture.path("dist/zml/reference/zml_api/index.html"));
        var api_roots = website.attributes(api, "data-site-root");
        const api_root = api_roots.next() orelse return error.InvalidSiteRoot;
        inline for ([_][]const u8{ "data-wasm", "data-sources" }, [_][]const u8{
            "zml-api/main.wasm", "zml-api/sources.tar",
        }) |attribute, asset| {
            var links = website.attributes(api, attribute);
            try std.testing.expectEqualStrings(
                try std.fmt.allocPrint(allocator, "{s}{s}", .{ api_root, asset }),
                links.next() orelse return error.MissingApiAssetLink,
            );
            const output = try std.fmt.allocPrint(allocator, "dist/{s}", .{asset});
            try std.testing.expect(try files.exists(std.testing.io, try fixture.path(output)));
        }
    }
    const redirect = try files.read(allocator, std.testing.io, try fixture.path("dist/index.html"));
    var roots = website.attributes(redirect, "href");
    const target = roots.next() orelse return error.MissingRedirectTarget;
    const refresh = try std.fmt.allocPrint(allocator, "content=\"0; url={s}\"", .{target});
    try std.testing.expect(std.mem.endsWith(u8, target, "/llmd/"));
    try std.testing.expect(std.mem.indexOf(u8, redirect, "http-equiv=\"refresh\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, redirect, refresh) != null);
    const start = try files.read(allocator, std.testing.io, try fixture.path("dist/llmd/tutorial/start/index.html"));
    try std.testing.expect(std.mem.indexOf(u8, start, "<h1>Start</h1>") != null);
    try std.testing.expect(try files.exists(
        std.testing.io,
        try fixture.path("dist/index.html"),
    ));
    try std.testing.expect(!try files.exists(
        std.testing.io,
        try fixture.path("dist/previous.txt"),
    ));
    const directory = try std.Io.Dir.cwd().openDir(
        std.testing.io,
        fixture.directory,
        .{ .iterate = true },
    );
    defer directory.close(std.testing.io);
    var entries = directory.iterate();
    while (try entries.next(std.testing.io)) |entry| {
        try std.testing.expect(!std.mem.startsWith(u8, entry.name, ".zine-build-"));
    }
}
