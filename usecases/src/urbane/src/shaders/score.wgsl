// Each invocation scores one neighborhood or building.
// The app aligns vals and weights by indicator and gives inactive indicators zero weight.
var score = 0.0;
for (var i = 0u; i < vals_length; i++) {
    score += vals[i] * weights[i];
}
return score;
