Feature: Admin product management

  Scenario: Adding a new product with the default quantity is visible immediately
    Given an admin is logged in
    When they submit a new product form with valid data
    Then the product appears in the public catalog

  Scenario: Adding a new product with quantity 0 stays hidden
    Given an admin is logged in
    When they submit a new product form with quantity 0
    Then the product does not yet appear in the public catalog

  Scenario: Adjusting a hidden product's stock upward makes it visible
    Given an admin is logged in
    When they submit a new product form with quantity 0
    When they adjust its stock upward
    Then the product appears in the public catalog

  Scenario: Forced capitals — a lowercase artist and catalogue number are stored and shown in capitals
    Given an admin is logged in
    When they quick-add a new artist with a lowercase name
    When they submit a new product form with that artist and a lowercase catalogue number
    Then the catalog shows the artist name and catalogue number in capitals

  Scenario: Searching Artiesten by a word-start fragment finds the right match, not a mid-word one
    Given an admin is logged in
    When they search Artiesten for "jeff"
    Then the results include "JEFF MILLS" and "SURGEON & JEFF MILLS" but not "DSJEFF"
