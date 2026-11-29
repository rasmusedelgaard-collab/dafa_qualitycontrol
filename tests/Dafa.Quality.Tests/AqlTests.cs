using Dafa.Quality.Core.Templates;

namespace Dafa.Quality.Tests;

/// <summary>Reference values from ISO 2859-1 Tables I and II-A/II-B; the web mirror (lib/aql.ts) has the same cases.</summary>
public sealed class AqlTests
{
    [Theory]
    [InlineData(8, "II", 'A')]
    [InlineData(100, "II", 'F')]
    [InlineData(1000, "II", 'J')]
    [InlineData(1000, "I", 'G')]
    [InlineData(1000, "III", 'K')]
    [InlineData(600000, "II", 'Q')]
    public void Code_letter(int lot, string level, char letter) => Assert.Equal(letter, Aql.CodeLetter(lot, level));

    [Theory]
    [InlineData(1000, "2.5", 80, 5, 6)]
    [InlineData(1000, "4.0", 80, 7, 8)]
    [InlineData(1000, "1.0", 80, 2, 3)]
    [InlineData(1000, "0.65", 80, 1, 2)]
    [InlineData(1000, "1.5", 80, 3, 4)]
    [InlineData(1000, "6.5", 80, 10, 11)]
    [InlineData(1000, "0.40", 125, 1, 2)]
    [InlineData(1000, "0.25", 50, 0, 1)]
    [InlineData(1000, "0.10", 125, 0, 1)]
    [InlineData(1000, "0.15", 80, 0, 1)]
    [InlineData(100, "2.5", 20, 1, 2)]
    [InlineData(100, "4.0", 20, 2, 3)]
    [InlineData(100, "1.0", 13, 0, 1)]
    [InlineData(5000, "2.5", 200, 10, 11)]
    [InlineData(5000, "4.0", 200, 14, 15)]
    [InlineData(5000, "0.65", 200, 3, 4)]
    [InlineData(500, "2.5", 50, 3, 4)]
    [InlineData(3000, "1.5", 125, 5, 6)]
    public void Normal_plans(int lot, string aql, int n, int ac, int re)
    {
        var plan = Aql.Plan(lot, "II", decimal.Parse(aql, System.Globalization.CultureInfo.InvariantCulture));
        Assert.Equal((n, ac, re), (plan.SampleSize, plan.Accept, plan.Reject));
    }

    [Theory]
    [InlineData(1000, "2.5", 80, 3, 4)]
    [InlineData(1000, "1.0", 80, 1, 2)]
    [InlineData(1000, "4.0", 80, 5, 6)]
    [InlineData(5000, "1.0", 200, 3, 4)]
    public void Tightened_plans(int lot, string aql, int n, int ac, int re)
    {
        var plan = Aql.Plan(lot, "II", decimal.Parse(aql, System.Globalization.CultureInfo.InvariantCulture), tightened: true);
        Assert.Equal((n, ac, re), (plan.SampleSize, plan.Accept, plan.Reject));
    }

    [Fact]
    public void Small_lot_is_inspected_completely()
    {
        var plan = Aql.Plan(3, "II", 0.65m);
        Assert.Equal((3, 0, 1), (plan.SampleSize, plan.Accept, plan.Reject));
    }

    [Fact]
    public void Non_table_value_is_rejected() => Assert.Throws<ArgumentOutOfRangeException>(() => Aql.Plan(100, "II", 3m));
}
