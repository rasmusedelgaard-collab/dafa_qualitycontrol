// Parameters of the DAFA Quality reporting model. In Power BI Desktop: Home › Transform data ›
// Manage parameters › New parameter, one per entry below (or paste each as a blank query and tick
// "Enable load" off). Name them exactly as written.

// BaseUrl (Text, required): the app's address without a trailing slash.
"https://quality.dafa.example" meta [IsParameterQuery = true, Type = "Text", IsParameterQueryRequired = true]

// FromDate (Date, optional): first day loaded, on each dataset's date column. Empty: everything
// (supplier-scores: the last 12 months).
null meta [IsParameterQuery = true, Type = "Date", IsParameterQueryRequired = false]

// ToDate (Date, optional): last day loaded (inclusive). Empty: up to today.
null meta [IsParameterQuery = true, Type = "Date", IsParameterQueryRequired = false]

// Site (Text, optional): one site code (e.g. DK). Empty: every site the API key may read.
"" meta [IsParameterQuery = true, Type = "Text", IsParameterQueryRequired = false]

// PageSize (Number, optional): rows per request, at most 5000. 5000 keeps the number of requests low.
5000 meta [IsParameterQuery = true, Type = "Number", IsParameterQueryRequired = false]
