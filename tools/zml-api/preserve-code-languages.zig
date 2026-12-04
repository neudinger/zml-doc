//! Preserve fenced code languages in the generated copy of Zig's API renderer.
const std = @import("std");

pub fn main(init: std.process.Init) !void {
    const allocator = init.arena.allocator();
    const io = init.io;
    const args = try init.minimal.args.toSlice(allocator);
    if (args.len != 3) return error.ExpectedRendererInputAndOutput;

    const cwd = std.Io.Dir.cwd();
    const renderer = try cwd.readFileAlloc(io, args[1], allocator, .unlimited);
    const old =
        \\try writer.print("<pre><code>{f}</code></pre>\n", .{fmtHtml(content)});
    ;
    const replacement =
        \\const tag = doc.string(data.code_block.tag);
        \\                    const language = if (tag.len == 0) "zig" else tag;
        \\                    try writer.print("<pre><code class=\"language-{f}\">{f}</code></pre>\n", .{
        \\                        fmtHtml(language), fmtHtml(content),
        \\                    });
    ;
    if (std.mem.count(u8, renderer, old) != 1) return error.ApiRendererCodeBlockPatternChanged;
    const adapted = try std.mem.replaceOwned(u8, allocator, renderer, old, replacement);
    try cwd.writeFile(io, .{ .sub_path = args[2], .data = adapted });
}
