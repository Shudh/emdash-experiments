/** Stable codes are data contracts. Edit labels freely; never reuse a code for a different meaning.
 * If semantics change, use a new code and retain historical mappings in Git.
 */
export const QUESTIONNAIRE_REVISION = 1;

export const QUESTION_OPTIONS: Record<string, Record<string, string>> = {
    "bangalore_duration": {
        "not_yet_relocated_to_bangalore": "Not yet relocated to Bangalore",
        "less_than_3_months": "Less than 3 months",
        "3_6_months": "3–6 months",
        "6_12_months": "6–12 months",
        "1_2_years": "1–2 years",
        "2_5_years": "2–5 years",
        "5_10_years": "5–10 years",
        "more_than_10_years": "More than 10 years",
        "since_birth": "Since birth"
    },
    "accommodation_type": {
        "rented_fully_furnished_apartment": "Rented fully furnished apartment",
        "rented_semi_furnished_apartment": "Rented semi-furnished apartment",
        "rented_unfurnished_apartment_house": "Rented unfurnished apartment / house",
        "self_owned_residence": "Self-owned residence",
        "parents_residence": "Parents’ residence",
        "siblings_residence": "Sibling’s residence",
        "other_relatives_residence": "Other relative’s residence",
        "friends_residence": "Friend’s residence",
        "pg_accommodation": "PG accommodation",
        "college_hostel": "College hostel",
        "company_accommodation": "Company accommodation",
        "hotel_airbnb_serviced_apartment": "Hotel / Airbnb / serviced apartment",
        "other": "Other"
    },
    "current_expense": {
        "below_inr_5000": "Below ₹5,000",
        "inr_5000_9999": "₹5,000–9,999",
        "inr_10000_14999": "₹10,000–14,999",
        "inr_15000_19999": "₹15,000–19,999",
        "inr_20000_29999": "₹20,000–29,999",
        "inr_30000_39999": "₹30,000–39,999",
        "inr_40000_59999": "₹40,000–59,999",
        "inr_60000_or_above": "₹60,000 or above",
        "no_accommodation_expense": "No accommodation expense",
        "paid_by_employer_sponsor": "Paid by employer / sponsor"
    },
    "tenancies_3y": {
        "none": "None",
        "one": "One",
        "two": "Two",
        "three": "Three",
        "four_or_more": "Four or more"
    },
    "previous_tenancy_duration": {
        "no_previous_completed_tenancy": "No previous completed tenancy",
        "less_than_3_months": "Less than 3 months",
        "3_6_months": "3–6 months",
        "6_12_months": "6–12 months",
        "1_2_years": "1–2 years",
        "2_3_years": "2–3 years",
        "more_than_3_years": "More than 3 years"
    },
    "previous_leaving_reason": {
        "employment_or_city_relocation": "Employment or city relocation",
        "agreement_expired": "Agreement expired",
        "rent_increase": "Rent increase",
        "owner_required_the_property": "Owner required the property",
        "better_accommodation": "Better accommodation",
        "household_requirements_changed": "Household requirements changed",
        "temporary_requirement_completed": "Temporary requirement completed",
        "property_or_maintenance_issues": "Property or maintenance issues",
        "other": "Other"
    },
    "move_reasons": {
        "closer_to_workplace_college": "Closer to workplace / college",
        "better_apartment_or_amenities": "Better apartment or amenities",
        "larger_living_space": "Larger living space",
        "lower_accommodation_expenses": "Lower accommodation expenses",
        "existing_agreement_ending": "Existing agreement ending",
        "new_employment_transfer": "New employment / transfer",
        "independent_living": "Independent living",
        "greater_privacy": "Greater privacy",
        "cooking_facilities": "Cooking facilities",
        "visitor_arrangements": "Visitor arrangements",
        "moving_in_with_other_occupants": "Moving in with other occupants",
        "temporary_assignment_training": "Temporary assignment / training",
        "waiting_for_another_property": "Waiting for another property",
        "other": "Other"
    },
    "occupation": {
        "permanent_employee": "Permanent employee",
        "contractual_employee": "Contractual employee",
        "self_employed_business": "Self-employed / business",
        "independent_consultant": "Independent consultant",
        "student": "Student",
        "intern_trainee": "Intern / trainee",
        "retired": "Retired",
        "joining_new_employment_shortly": "Joining new employment shortly",
        "currently_not_employed": "Currently not employed",
        "other": "Other"
    },
    "consultant_time_limited": {
        "yes": "Yes",
        "no": "No",
        "not_yet_known": "Not yet known"
    },
    "monthly_income": {
        "below_inr_30000": "Below ₹30,000",
        "inr_30000_49999": "₹30,000–49,999",
        "inr_50000_74999": "₹50,000–74,999",
        "inr_75000_99999": "₹75,000–99,999",
        "inr_1_1_49_lakhs": "₹1–1.49 lakhs",
        "inr_1_5_1_99_lakhs": "₹1.5–1.99 lakhs",
        "inr_2_2_99_lakhs": "₹2–2.99 lakhs",
        "inr_3_4_99_lakhs": "₹3–4.99 lakhs",
        "inr_5_lakhs_or_above": "₹5 lakhs or above",
        "rent_funded_through_savings": "Rent funded through savings",
        "rent_funded_by_sponsor": "Rent funded by sponsor"
    },
    "relationships": {
        "husband_wife": "Husband / wife",
        "partner": "Partner",
        "son_daughter": "Son / daughter",
        "father_mother": "Father / mother",
        "brother_sister": "Brother / sister",
        "cousin": "Cousin",
        "uncle_aunt": "Uncle / aunt",
        "other_relative": "Other relative",
        "friend": "Friend",
        "colleague": "Colleague",
        "classmate": "Classmate",
        "other": "Other"
    },
    "household_continuity": {
        "yes_for_less_than_6_months": "Yes, for less than 6 months",
        "yes_for_6_12_months": "Yes, for 6–12 months",
        "yes_for_more_than_one_year": "Yes, for more than one year",
        "only_some_occupants_live_together": "Only some occupants live together",
        "no_this_is_a_new_arrangement": "No, this is a new arrangement"
    },
    "previous_shared_rental": {
        "yes_all_occupants": "Yes, all occupants",
        "yes_some_occupants": "Yes, some occupants",
        "no": "No"
    },
    "rent_payer": {
        "applicant_alone": "Applicant alone",
        "shared_between_two_occupants": "Shared between two occupants",
        "shared_between_three_or_more_occupants": "Shared between three or more occupants",
        "parent_family_sponsor": "Parent / family sponsor",
        "employer_company": "Employer / company",
        "other": "Other"
    },
    "all_payers_sign": {
        "yes": "Yes",
        "no": "No",
        "to_be_discussed": "To be discussed"
    },
    "company_assignment": {
        "yes": "Yes",
        "no": "No",
        "not_yet_known": "Not yet known"
    },
    "anticipated_stay": {
        "less_than_3_months": "Less than 3 months",
        "3_4_months": "3–4 months",
        "5_6_months": "5–6 months",
        "7_9_months": "7–9 months",
        "10_12_months": "10–12 months",
        "1_2_years": "1–2 years",
        "more_than_2_years": "More than 2 years",
        "dependent_on_completion_of_work_course": "Dependent on completion of work / course",
        "not_yet_determined": "Not yet determined"
    },
    "overnight_visitors": {
        "rarely_or_never": "Rarely or never",
        "occasionally": "Occasionally",
        "a_few_times_a_month": "A few times a month",
        "regularly": "Regularly",
        "extended_visits_by_family_or_friends": "Extended visits by family or friends",
        "not_yet_known": "Not yet known"
    }
};

export function optionsFor(key: string): Record<string, string> {
    if (!Object.hasOwn(QUESTION_OPTIONS, key)) throw new Error(`Missing options for ${key}`);
    return QUESTION_OPTIONS[key]!;
}

export function displayAnswer(key: string, value: string | number | null): string {
    if (value === null) return "Not provided";
    const options = Object.hasOwn(QUESTION_OPTIONS, key) ? QUESTION_OPTIONS[key] : undefined;
    return options && Object.hasOwn(options, String(value)) ? options[String(value)]! : String(value);
}
