using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Migrations.Operations;
using Microsoft.Extensions.Logging;

namespace Dafa.Quality.Infrastructure.Data;

/// <summary>
/// Round 3, batch B: brings an EnsureCreated database (the test site) up to the model when the
/// change only adds things: missing tables, missing columns (NOT NULL ones get the type's default,
/// such as '' or 0, for the existing rows) and missing indexes. Nothing is dropped or changed.
/// Returns false, having changed nothing, when the database has a column the model no longer has,
/// a column whose nullability differs, an operation it does not know, or when a statement fails;
/// the caller then falls back to its old rule. A change of column type or length is not detected.
/// SQLite rules: an added NOT NULL column always carries a DEFAULT; constraints and foreign keys
/// are never added with ALTER TABLE (a foreign key only comes with a new table's CREATE TABLE; a
/// separate foreign key operation means "not possible"); tables and indexes use IF NOT EXISTS. All
/// statements run in one transaction, so a failure leaves the database as it was. On a database
/// that already matches the model nothing is run.
/// </summary>
public static class SchemaUpgrader
{
    private sealed record DbShape(Dictionary<string, Dictionary<string, bool>> Tables, HashSet<(string Table, string Index)> Indexes);

    public static async Task<bool> TryUpgradeAsync(AppDbContext db, ILogger logger, CancellationToken ct)
    {
        try
        {
            var model = db.GetService<IDesignTimeModel>().Model;
            var target = model.GetRelationalModel();
            var all = db.GetService<IMigrationsModelDiffer>().GetDifferences(null, target);
            var shape = await ReadShapeAsync(db, ct);
            var todo = new List<MigrationOperation>();
            var created = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var operation in all)
            {
                switch (operation)
                {
                    case EnsureSchemaOperation:
                        break;
                    case CreateTableOperation table when !shape.Tables.ContainsKey(table.Name):
                        todo.Add(table);
                        created.Add(table.Name);
                        break;
                    case CreateTableOperation table:
                        var existing = shape.Tables[table.Name];
                        var wanted = table.Columns.Select(c => c.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
                        var extra = existing.Keys.Where(c => !wanted.Contains(c)).ToList();
                        if (extra.Count > 0)
                        {
                            logger.LogWarning("Schema upgrade not possible: {Table} has column(s) the model no longer has ({Columns}).", table.Name, string.Join(", ", extra));
                            return false;
                        }
                        foreach (var column in table.Columns)
                        {
                            if (existing.TryGetValue(column.Name, out var nullable))
                            {
                                if (nullable != column.IsNullable)
                                {
                                    logger.LogWarning("Schema upgrade not possible: {Table}.{Column} changed nullability.", table.Name, column.Name);
                                    return false;
                                }
                                continue;
                            }
                            column.Table = table.Name;
                            column.Schema = table.Schema;
                            if (!column.IsNullable && column.DefaultValue is null && column.DefaultValueSql is null && column.ComputedColumnSql is null)
                            {
                                column.DefaultValue = DefaultFor(column.ClrType);
                            }
                            todo.Add(column);
                        }
                        break;
                    case CreateIndexOperation index:
                        if (created.Contains(index.Table) || !shape.Indexes.Contains((index.Table.ToLowerInvariant(), index.Name.ToLowerInvariant())))
                        {
                            todo.Add(index);
                        }
                        break;
                    default:
                        logger.LogWarning("Schema upgrade not possible: unexpected operation {Operation}.", operation.GetType().Name);
                        return false;
                }
            }
            if (todo.Count == 0)
            {
                return true;
            }
            var commands = db.GetService<IMigrationsSqlGenerator>().Generate(todo, model);
            var sqlite = db.ProviderName == "Sqlite";
            var connection = db.Database.GetDbConnection();
            await db.Database.OpenConnectionAsync(ct);
            try
            {
                await using var transaction = await connection.BeginTransactionAsync(ct);
                foreach (var command in commands)
                {
                    await using var sql = connection.CreateCommand();
                    sql.Transaction = transaction;
                    sql.CommandText = sqlite ? IfNotExists(command.CommandText) : command.CommandText;
                    await sql.ExecuteNonQueryAsync(ct);
                }
                await transaction.CommitAsync(ct);
            }
            finally
            {
                await db.Database.CloseConnectionAsync();
            }
            logger.LogWarning("Upgraded the database schema in place: {Tables} table(s), {Columns} column(s), {Indexes} index(es) added.",
                todo.OfType<CreateTableOperation>().Count(), todo.OfType<AddColumnOperation>().Count(), todo.OfType<CreateIndexOperation>().Count());
            return true;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Schema upgrade in place failed; nothing was changed.");
            return false;
        }
    }

    /// <summary>
    /// SQLite: tables and indexes are created only when missing (CREATE ... IF NOT EXISTS), so a
    /// second run or an index that already exists under that name never fails the upgrade.
    /// </summary>
    internal static string IfNotExists(string sql)
    {
        var text = sql.TrimStart();
        foreach (var head in new[] { "CREATE UNIQUE INDEX ", "CREATE INDEX ", "CREATE TABLE " })
        {
            if (text.StartsWith(head, StringComparison.OrdinalIgnoreCase) && !text.StartsWith(head + "IF NOT EXISTS ", StringComparison.OrdinalIgnoreCase))
            {
                return head + "IF NOT EXISTS " + text[head.Length..];
            }
        }
        return sql;
    }

    private static object DefaultFor(Type type)
    {
        var clr = Nullable.GetUnderlyingType(type) ?? type;
        if (clr == typeof(string))
        {
            return "";
        }
        if (clr == typeof(byte[]))
        {
            return Array.Empty<byte>();
        }
        return Activator.CreateInstance(clr)!;
    }

    /// <summary>Tables with their columns (name → nullable) and the indexes, all names lower-case for the index set.</summary>
    private static async Task<DbShape> ReadShapeAsync(AppDbContext db, CancellationToken ct)
    {
        var sqlite = db.ProviderName == "Sqlite";
        var columnsSql = sqlite
            ? "SELECT m.name, p.name, p.\"notnull\" FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'"
            : "SELECT t.name, c.name, CASE WHEN c.is_nullable = 1 THEN 0 ELSE 1 END FROM sys.tables t JOIN sys.columns c ON c.object_id = t.object_id WHERE t.is_ms_shipped = 0";
        var indexesSql = sqlite
            ? "SELECT tbl_name, name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'"
            : "SELECT t.name, i.name FROM sys.indexes i JOIN sys.tables t ON t.object_id = i.object_id WHERE t.is_ms_shipped = 0 AND i.name IS NOT NULL";
        var tables = new Dictionary<string, Dictionary<string, bool>>(StringComparer.OrdinalIgnoreCase);
        var indexes = new HashSet<(string, string)>();
        var connection = db.Database.GetDbConnection();
        await db.Database.OpenConnectionAsync(ct);
        try
        {
            await ReadAsync(connection, columnsSql, reader =>
            {
                var table = reader.GetString(0);
                if (!tables.TryGetValue(table, out var columns))
                {
                    columns = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
                    tables[table] = columns;
                }
                columns[reader.GetString(1)] = Convert.ToInt64(reader.GetValue(2)) == 0;
            }, ct);
            await ReadAsync(connection, indexesSql, reader => indexes.Add((reader.GetString(0).ToLowerInvariant(), reader.GetString(1).ToLowerInvariant())), ct);
        }
        finally
        {
            await db.Database.CloseConnectionAsync();
        }
        return new DbShape(tables, indexes);
    }

    private static async Task ReadAsync(DbConnection connection, string sql, Action<DbDataReader> row, CancellationToken ct)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            row(reader);
        }
    }
}
