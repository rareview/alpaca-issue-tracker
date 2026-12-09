<?php
/**
 * Seed a second user for Playground end-to-end assignment and notification checks.
 *
 * @package Alpaca_Issue_Tracker
 */

$alpaca_e2e_recipient_login = 'alpaca-e2e-recipient';
$alpaca_e2e_recipient_id    = username_exists( $alpaca_e2e_recipient_login );

if ( false === $alpaca_e2e_recipient_id ) {
	$alpaca_e2e_recipient_id = wp_insert_user(
		array(
			'user_login' => $alpaca_e2e_recipient_login,
			'user_pass'  => 'alpaca-e2e-password',
			'user_email' => 'alpaca-e2e-recipient@example.test',
			'role'       => 'administrator',
			'first_name' => 'Alpaca',
			'last_name'  => 'E2E Recipient',
		)
	);
}

if ( is_wp_error( $alpaca_e2e_recipient_id ) ) {
	wp_die( esc_html( $alpaca_e2e_recipient_id->get_error_message() ) );
}

$alpaca_e2e_recipient = get_user_by( 'id', $alpaca_e2e_recipient_id );

if ( ! $alpaca_e2e_recipient instanceof WP_User ) {
	wp_die(
		esc_html__(
			'Could not create the Playground end-to-end recipient.',
			'alpaca-issue-tracker'
		)
	);
}

wp_set_password( 'alpaca-e2e-password', $alpaca_e2e_recipient->ID );

if ( ! function_exists( 'alpaistr_get_or_create_user_taxonomy_term' ) ) {
	wp_die(
		esc_html__(
			'Could not create the Playground end-to-end assignee.',
			'alpaca-issue-tracker'
		)
	);
}

$alpaca_e2e_assignee_term_id = alpaistr_get_or_create_user_taxonomy_term(
	$alpaca_e2e_recipient,
	'alpaca_assignee'
);

if ( is_wp_error( $alpaca_e2e_assignee_term_id ) ) {
	wp_die( esc_html( $alpaca_e2e_assignee_term_id->get_error_message() ) );
}
